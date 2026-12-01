CREATE TABLE `saidas_da_conta` (
	`id` int AUTO_INCREMENT NOT NULL,
	`motivo` varchar(40) NOT NULL,
	`comentario` text,
	`pedido_em` bigint NOT NULL,
	CONSTRAINT `saidas_da_conta_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` ADD `exclusao_pedida_em` bigint;--> statement-breakpoint
CREATE INDEX `saidas_da_conta_pedido_em_idx` ON `saidas_da_conta` (`pedido_em`);--> statement-breakpoint
CREATE INDEX `users_exclusao_pedida_idx` ON `users` (`exclusao_pedida_em`);