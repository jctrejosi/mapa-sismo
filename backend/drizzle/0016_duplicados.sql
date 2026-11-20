ALTER TABLE "necesidades" ADD COLUMN "posible_duplicado_de" integer;--> statement-breakpoint
ALTER TABLE "necesidades" ADD COLUMN "similitud_duplicado" numeric(3, 2);--> statement-breakpoint
ALTER TABLE "necesidades" ADD COLUMN "senales_duplicado" jsonb;--> statement-breakpoint
ALTER TABLE "reportes_danos" ADD COLUMN "posible_duplicado_de" integer;--> statement-breakpoint
ALTER TABLE "reportes_danos" ADD COLUMN "similitud_duplicado" numeric(3, 2);--> statement-breakpoint
ALTER TABLE "reportes_danos" ADD COLUMN "senales_duplicado" jsonb;