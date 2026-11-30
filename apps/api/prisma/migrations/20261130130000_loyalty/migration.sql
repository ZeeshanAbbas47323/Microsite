-- AlterTable
ALTER TABLE `customers` ADD COLUMN `points_balance` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `referral_code` VARCHAR(32) NULL;

-- AlterTable
ALTER TABLE `discounts` ADD COLUMN `first_order_only` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `kind` ENUM('manual', 'reward', 'referral') NOT NULL DEFAULT 'manual',
    ADD COLUMN `owner_customer_id` CHAR(36) NULL,
    ADD COLUMN `referrer_customer_id` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `loyalty_entries` (
    `id` CHAR(36) NOT NULL,
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `points` INTEGER NOT NULL,
    `reason` ENUM('order', 'referral', 'redeem', 'reversal', 'adjust') NOT NULL,
    `order_id` CHAR(36) NULL,
    `note` VARCHAR(200) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `loyalty_entries_store_id_created_at_idx`(`store_id`, `created_at`),
    INDEX `loyalty_entries_customer_id_created_at_idx`(`customer_id`, `created_at`),
    INDEX `loyalty_entries_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `customers_store_id_referral_code_key` ON `customers`(`store_id`, `referral_code`);

-- AddForeignKey
ALTER TABLE `loyalty_entries` ADD CONSTRAINT `loyalty_entries_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

