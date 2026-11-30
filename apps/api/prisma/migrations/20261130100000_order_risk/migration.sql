-- AlterTable
ALTER TABLE `orders` ADD COLUMN `confirm_status` ENUM('none', 'pending', 'confirmed', 'declined') NOT NULL DEFAULT 'none',
    ADD COLUMN `confirm_token` VARCHAR(48) NULL,
    ADD COLUMN `confirmed_at` DATETIME(3) NULL,
    ADD COLUMN `risk_level` ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'low',
    ADD COLUMN `risk_reasons` JSON NULL,
    ADD COLUMN `risk_score` INTEGER NOT NULL DEFAULT 0,
    MODIFY `status` ENUM('pending_sync', 'synced', 'sync_failed', 'cancelled', 'on_hold') NOT NULL DEFAULT 'pending_sync';

-- CreateTable
CREATE TABLE `blocked_phones` (
    `id` CHAR(36) NOT NULL,
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `reason` VARCHAR(200) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `blocked_phones_store_id_phone_key`(`store_id`, `phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `orders_confirm_token_key` ON `orders`(`confirm_token`);

-- CreateIndex
CREATE INDEX `orders_store_id_risk_level_idx` ON `orders`(`store_id`, `risk_level`);

-- AddForeignKey
ALTER TABLE `blocked_phones` ADD CONSTRAINT `blocked_phones_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

