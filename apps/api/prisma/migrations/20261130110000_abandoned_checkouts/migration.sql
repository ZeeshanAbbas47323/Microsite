-- CreateTable
CREATE TABLE `abandoned_checkouts` (
    `id` CHAR(36) NOT NULL,
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `token` VARCHAR(48) NOT NULL,
    `customer_name` VARCHAR(120) NULL,
    `customer_phone` VARCHAR(20) NOT NULL,
    `city` VARCHAR(80) NULL,
    `items` JSON NOT NULL,
    `subtotal` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `status` ENUM('open', 'reminded', 'recovered') NOT NULL DEFAULT 'open',
    `reminder_count` INTEGER NOT NULL DEFAULT 0,
    `reminded_at` DATETIME(3) NULL,
    `recovered_order_id` CHAR(36) NULL,
    `recovered_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `abandoned_checkouts_token_key`(`token`),
    INDEX `abandoned_checkouts_store_id_status_updated_at_idx`(`store_id`, `status`, `updated_at`),
    INDEX `abandoned_checkouts_store_id_customer_phone_idx`(`store_id`, `customer_phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `abandoned_checkouts` ADD CONSTRAINT `abandoned_checkouts_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

