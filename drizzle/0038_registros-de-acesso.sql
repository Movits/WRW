CREATE TABLE `registros_de_acesso_guardados` (
	`id` int AUTO_INCREMENT NOT NULL,
	`conta_id` int NOT NULL,
	`email_cifrado` text,
	`origem` varchar(20) NOT NULL,
	`acao` varchar(100),
	`ip_address` varchar(45),
	`user_agent` text,
	`ocorrido_em` bigint NOT NULL,
	`ultimo_uso_em` bigint,
	`apagar_em` bigint NOT NULL,
	CONSTRAINT `registros_de_acesso_guardados_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `registros_de_acesso_apagar_em_idx` ON `registros_de_acesso_guardados` (`apagar_em`);--> statement-breakpoint
CREATE INDEX `registros_de_acesso_conta_idx` ON `registros_de_acesso_guardados` (`conta_id`);