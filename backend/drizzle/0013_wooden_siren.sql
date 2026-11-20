CREATE TABLE "ajustes" (
	"clave" varchar(80) PRIMARY KEY NOT NULL,
	"valor" text NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
