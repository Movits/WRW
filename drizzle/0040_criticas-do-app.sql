CREATE TABLE `criticas_do_app` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`texto` text NOT NULL,
	`tela` varchar(200) NOT NULL,
	`aparelho` varchar(20) NOT NULL,
	`criada_em` bigint NOT NULL,
	CONSTRAINT `criticas_do_app_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `criticas_do_app_criada_em_idx` ON `criticas_do_app` (`criada_em`,`id`);--> statement-breakpoint
CREATE INDEX `criticas_do_app_user_idx` ON `criticas_do_app` (`userId`);