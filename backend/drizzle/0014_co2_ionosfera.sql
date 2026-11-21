CREATE TABLE IF NOT EXISTS "estaciones_co2" (
	"id" serial PRIMARY KEY NOT NULL,
	"codigo" varchar(40) NOT NULL,
	"ciudad" varchar(50) DEFAULT 'manizales' NOT NULL,
	"nombre" varchar(150) NOT NULL,
	"barrio" varchar(150),
	"zona" varchar(20) DEFAULT 'zona_1' NOT NULL,
	"lat" numeric(10, 7) NOT NULL,
	"lng" numeric(10, 7) NOT NULL,
	"radio_m" integer DEFAULT 1100 NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lecturas_co2" (
	"id" serial PRIMARY KEY NOT NULL,
	"estacion_id" integer NOT NULL,
	"referencia_id" integer,
	"vm_mv" numeric(8, 4) NOT NULL,
	"f_mod_hz" numeric(6, 2) DEFAULT '350' NOT NULL,
	"f0_mhz" numeric(8, 4) NOT NULL,
	"muestras_ne" jsonb NOT NULL,
	"ne_zona" numeric(12, 4) NOT NULL,
	"ne_referencia" numeric(12, 4) NOT NULL,
	"asimetria_pct" numeric(6, 2) NOT NULL,
	"nivel" varchar(20) NOT NULL,
	"alerta_activa" boolean DEFAULT false NOT NULL,
	"origen" varchar(20) DEFAULT 'simulado' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lecturas_co2" ADD CONSTRAINT "lecturas_co2_estacion_id_estaciones_co2_id_fk" FOREIGN KEY ("estacion_id") REFERENCES "public"."estaciones_co2"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lecturas_co2" ADD CONSTRAINT "lecturas_co2_referencia_id_estaciones_co2_id_fk" FOREIGN KEY ("referencia_id") REFERENCES "public"."estaciones_co2"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_estaciones_co2_codigo" ON "estaciones_co2" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_estaciones_co2_ciudad" ON "estaciones_co2" USING btree ("ciudad");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lecturas_co2_estacion" ON "lecturas_co2" USING btree ("estacion_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lecturas_co2_created" ON "lecturas_co2" USING btree ("created_at");