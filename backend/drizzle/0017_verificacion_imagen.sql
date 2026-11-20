ALTER TABLE "necesidades" ADD COLUMN "imagen_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "necesidades" ADD COLUMN "verificacion_imagen" jsonb;--> statement-breakpoint
ALTER TABLE "reportes_danos" ADD COLUMN "imagen_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "reportes_danos" ADD COLUMN "verificacion_imagen" jsonb;