ALTER TABLE `entidade_membros` ADD `eh_mei` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `entidade_membros` ADD `razao_social_cifrada` text;--> statement-breakpoint
ALTER TABLE `importacoes_de_entidade` ADD `aviso_aos_associados_em` bigint;--> statement-breakpoint
ALTER TABLE `importacoes_de_entidade` ADD `prova_do_aviso_guardada` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `pedidos_pela_entidade` ADD `autorizado_por` varchar(120);--> statement-breakpoint
ALTER TABLE `pedidos_pela_entidade` ADD `autorizado_por_meio` varchar(20);