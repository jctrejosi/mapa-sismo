import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Module,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { estadoVoz, transcribir } from './stt-providers';

/**
 * Voz → texto para el asistente Sísmico.
 *
 * El navegador graba cada frase y la sube aquí; el backend la transcribe con
 * Groq (nube) y, si no está disponible, con Paimon (local). Ver stt-providers.ts.
 * El navegador nunca habla directo con los proveedores ni conoce sus claves.
 */

/** Una frase hablada pesa pocos KB; 5 MB cubre de sobra ~1 min de audio. */
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

interface AudioUpload {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

@Controller('voz')
@Throttle({ default: { limit: 40, ttl: 60_000 } })
export class VozController {
  private readonly logger = new Logger('Voz');

  /**
   * GET /api/voz/estado — qué proveedor está en uso, si Groq y Paimon responden y
   * cuántas frases ha transcrito cada uno. Para comprobar la configuración desde el
   * navegador. No expone claves; las comprobaciones se cachean 30 s.
   */
  @Get('estado')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  estado() {
    return estadoVoz();
  }

  @Post('transcribir')
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: MAX_AUDIO_BYTES, files: 1 } }))
  async transcribir(@UploadedFile() audio?: AudioUpload) {
    if (!audio?.buffer?.length) throw new BadRequestException('Falta el audio (campo "audio")');
    if (audio.mimetype && !audio.mimetype.startsWith('audio/') && !audio.mimetype.startsWith('video/webm')) {
      throw new BadRequestException('El archivo no es un audio');
    }
    try {
      const r = await transcribir(
        { buffer: audio.buffer, mimetype: audio.mimetype, filename: audio.originalname },
        (provider, error) => this.logger.warn(`Falló ${provider}: ${error} — probando el siguiente proveedor`),
      );
      // Sin el texto: puede contener teléfonos u otros datos personales.
      this.logger.log(`Transcrito con ${r.provider} en ${r.ms} ms (${r.text.length} caracteres)`);
      return { text: r.text, provider: r.provider };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(message);
      throw new HttpException(message, HttpStatus.BAD_GATEWAY);
    }
  }
}

@Module({ controllers: [VozController] })
export class VozModule {}
