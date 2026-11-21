#include "queue.h"

#include <LittleFS.h>
#include <Preferences.h>

#include "app_config.h"

namespace {

constexpr const char* DIR_PATH = "/sos";
constexpr size_t ID_MAX = 40;

uint32_t g_seq = 0;

void ensureDir() {
  if (!LittleFS.exists(DIR_PATH)) LittleFS.mkdir(DIR_PATH);
}

// LittleFS puede devolver "00000012_x.json" o "/sos/00000012_x.json" según la
// versión del core; nos quedamos siempre con el nombre base.
String baseName(String name) {
  const int slash = name.lastIndexOf('/');
  if (slash >= 0) name.remove(0, slash + 1);
  return name;
}

// "00000012_<id>.json" -> "<id>"
String idFromName(const String& name) {
  const int us = name.indexOf('_');
  if (us < 0) return String();
  String s = name.substring(us + 1);
  if (s.endsWith(".json")) s.remove(s.length() - 5);
  return s;
}

String pathFor(uint32_t seq, const char* id) {
  char buf[96];
  snprintf(buf, sizeof(buf), "%s/%08lu_%s.json", DIR_PATH, (unsigned long)seq, id);
  return String(buf);
}

String findPath(const char* id) {
  if (!id || !*id) return String();
  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return String();

  String found;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    const String base = baseName(f.name());
    if (!f.isDirectory() && idFromName(base) == id) {
      found = String(DIR_PATH) + "/" + base;
      f.close();
      break;
    }
    f.close();
  }
  dir.close();
  return found;
}

uint32_t maxSeq() {
  uint32_t mx = 0;
  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return 0;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    const String base = baseName(f.name());
    const int us = base.indexOf('_');
    if (us > 0) {
      const uint32_t s = (uint32_t)strtoul(base.substring(0, us).c_str(), nullptr, 10);
      if (s > mx) mx = s;
    }
    f.close();
  }
  dir.close();
  return mx;
}

bool deleteOldest() {
  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return false;

  String oldest;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    if (!f.isDirectory()) {
      const String base = baseName(f.name());
      // El nombre empieza por el seq: el orden lexicográfico es el de llegada.
      if (oldest.length() == 0 || base < oldest) oldest = base;
    }
    f.close();
  }
  dir.close();

  if (oldest.length() == 0) return false;
  return LittleFS.remove(String(DIR_PATH) + "/" + oldest);
}

size_t countFiles(bool onlyPending) {
  size_t n = 0;
  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return 0;

  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    if (!f.isDirectory()) {
      if (!onlyPending) {
        n++;
      } else {
        JsonDocument doc;
        if (!deserializeJson(doc, f) && ((doc["fwd"] | 1) == 0)) n++;
      }
    }
    f.close();
  }
  dir.close();
  return n;
}

bool writeDoc(const String& path, JsonDocument& doc) {
  File f = LittleFS.open(path.c_str(), "w");
  if (!f) return false;
  const size_t written = serializeJson(doc, f);
  f.close();
  if (written == 0) {
    LittleFS.remove(path.c_str());
    return false;
  }
  return true;
}

bool rewrite(const char* id, JsonDocument& doc) {
  const String path = findPath(id);
  if (path.length() == 0) return false;
  return writeDoc(path, doc);
}

struct Entry {
  uint32_t seq;
  char id[ID_MAX + 1];
};

}  // namespace

namespace queue {

void begin() {
  if (!LittleFS.begin(true)) {
    Serial.println("[QUEUE] ERROR: no se pudo montar LittleFS");
    return;
  }
  ensureDir();

  Preferences prefs;
  prefs.begin("q", true);
  const uint32_t saved = prefs.getUInt("seq", 0);
  prefs.end();

  const uint32_t onDisk = maxSeq();
  g_seq = saved > onDisk ? saved : onDisk;

  Serial.printf("[QUEUE] listo: %u mensajes (seq=%lu)\n",
                (unsigned)total(), (unsigned long)g_seq);
}

bool put(JsonDocument& doc) {
  const char* id = doc["id"] | "";
  if (!id[0]) return false;

  ensureDir();

  // Idempotencia: si ya existe, no se duplica.
  if (findPath(id).length() > 0) return true;

  while (countFiles(false) >= QUEUE_CAPACITY) {
    if (!deleteOldest()) break;
  }

  g_seq++;

  doc["seq"] = g_seq;
  doc["fwd"] = 0;
  doc["att"] = 0;
  if (!doc["rx"].is<uint64_t>()) {
    const time_t now = time(nullptr);
    doc["rx"] = (uint64_t)(now > 1600000000 ? (uint64_t)now * 1000ULL
                                           : (uint64_t)millis());
  }

  if (!writeDoc(pathFor(g_seq, id), doc)) {
    g_seq--;
    return false;
  }

  Preferences prefs;
  prefs.begin("q", false);
  prefs.putUInt("seq", g_seq);
  prefs.end();
  return true;
}

bool has(const char* id) { return findPath(id).length() > 0; }

bool get(const char* id, JsonDocument& out) {
  const String path = findPath(id);
  if (path.length() == 0) return false;

  File f = LittleFS.open(path.c_str(), "r");
  if (!f) return false;
  const DeserializationError err = deserializeJson(out, f);
  f.close();
  return !err;
}

bool list(JsonArray& out, uint64_t sinceTs, size_t limit, bool onlySos) {
  if (limit == 0) return true;

  static Entry entries[QUEUE_CAPACITY];
  size_t n = 0;

  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return false;

  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    if (!f.isDirectory() && n < QUEUE_CAPACITY) {
      JsonDocument doc;
      if (!deserializeJson(doc, f)) {
        const char* kind = doc["kind"] | "sos";
        const uint64_t ts = doc["ts"] | (uint64_t)0;
        const char* id = doc["id"] | "";
        const bool kindOk = !onlySos || strcmp(kind, "sos") == 0;
        if (kindOk && ts >= sinceTs && id[0]) {
          entries[n].seq = doc["seq"] | (uint32_t)0;
          strncpy(entries[n].id, id, ID_MAX);
          entries[n].id[ID_MAX] = '\0';
          n++;
        }
      }
    }
    f.close();
  }
  dir.close();

  // Más recientes primero (por orden de llegada al nodo).
  for (size_t i = 1; i < n; i++) {
    const Entry key = entries[i];
    size_t j = i;
    while (j > 0 && entries[j - 1].seq < key.seq) {
      entries[j] = entries[j - 1];
      j--;
    }
    entries[j] = key;
  }

  size_t added = 0;
  for (size_t i = 0; i < n && added < limit; i++) {
    JsonDocument doc;
    if (!get(entries[i].id, doc)) continue;
    out.add(doc.as<JsonObject>());
    added++;
  }
  return true;
}

bool oldest_pending(JsonDocument& out) {
  uint32_t bestSeq = 0;
  String bestId;

  File dir = LittleFS.open(DIR_PATH);
  if (!dir) return false;

  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    if (!f.isDirectory()) {
      JsonDocument doc;
      if (!deserializeJson(doc, f)) {
        const uint32_t fwd = doc["fwd"] | 1;
        const uint32_t att = doc["att"] | 0;
        const uint32_t seq = doc["seq"] | 0;
        const char* id = doc["id"] | "";
        if (fwd == 0 && att < MAX_ATTEMPTS && id[0] &&
            (bestId.length() == 0 || seq < bestSeq)) {
          bestSeq = seq;
          bestId = id;
        }
      }
    }
    f.close();
  }
  dir.close();

  if (bestId.length() == 0) return false;
  return get(bestId.c_str(), out);
}

bool mark_forwarded(const char* id) {
  JsonDocument doc;
  if (!get(id, doc)) return false;
  doc["fwd"] = 1;
  return rewrite(id, doc);
}

bool bump_attempt(const char* id) {
  JsonDocument doc;
  if (!get(id, doc)) return false;
  const uint32_t att = (doc["att"] | 0U) + 1;
  doc["att"] = att;
  doc["fwd"] = att >= MAX_ATTEMPTS ? 2 : 0;
  return rewrite(id, doc);
}

bool remove(const char* id) {
  const String path = findPath(id);
  if (path.length() == 0) return false;
  return LittleFS.remove(path);
}

size_t total() { return countFiles(false); }

size_t pending() { return countFiles(true); }

}  // namespace queue
