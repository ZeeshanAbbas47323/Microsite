-- AlterTable
ALTER TABLE `orders` ADD COLUMN `source` VARCHAR(20) NULL;

-- AlterTable
ALTER TABLE `store_daily_stats` ADD COLUMN `cart_sessions` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `checkout_sessions` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `product_sessions` INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `store_source_stats` (
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `day` DATE NOT NULL,
    `source` VARCHAR(20) NOT NULL,
    `visits` INTEGER NOT NULL DEFAULT 0,
    `orders` INTEGER NOT NULL DEFAULT 0,
    `revenue` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`store_id`, `day`, `source`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `store_source_stats` ADD CONSTRAINT `store_source_stats_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

