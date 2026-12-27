CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`kind` text NOT NULL,
	`quantity` integer NOT NULL,
	`note` text,
	`recorded_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "stock_movements_kind_valid" CHECK("stock_movements"."kind" IN ('receipt', 'write_off')),
	CONSTRAINT "stock_movements_quantity_range" CHECK("stock_movements"."quantity" >= 1 AND "stock_movements"."quantity" <= 1000000000)
);
--> statement-breakpoint
CREATE INDEX `stock_movements_product_id_id_idx` ON `stock_movements` (`product_id`,`id`);