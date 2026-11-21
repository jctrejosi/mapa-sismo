CREATE TABLE "import_origen" (
	"id" serial PRIMARY KEY NOT NULL,
	"fuente" varchar(40) NOT NULL,
	"origen_id" varchar(120) NOT NULL,
	"entidad" varchar(30) NOT NULL,
	"destino_tabla" varchar(40) NOT NULL,
	"destino_id" integer NOT NULL,
	"destino_aux_id" integer,
	"origen_url" varchar(255),
	"hash" varchar(64) NOT NULL,
	"importado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_import_origen" ON "import_origen" USING btree ("fuente","origen_id","entidad");--> statement-breakpoint
CREATE INDEX "idx_import_origen_destino" ON "import_origen" USING btree ("destino_tabla","destino_id");