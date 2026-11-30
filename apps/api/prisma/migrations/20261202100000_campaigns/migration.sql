-- AlterTable
ALTER TABLE `orders` ADD COLUMN `campaign` VARCHAR(40) NULL;

-- CreateTable
CREATE TABLE `campaigns` (
    `id` CHAR(36) NOT NULL,
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `slug` VARCHAR(40) NOT NULL,
    `audience` VARCHAR(20) NOT NULL,
    `city` VARCHAR(80) NULL,
    `message` VARCHAR(1000) NOT NULL,
    `discount_code` VARCHAR(32) NULL,
    `product_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `campaigns_store_id_created_at_idx`(`store_id`, `created_at`),
    UNIQUE INDEX `campaigns_store_id_slug_key`(`store_id`, `slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `campaign_recipients` (
    `id` CHAR(36) NOT NULL,
    `campaign_id` CHAR(36) NOT NULL,
    `customer_id` CHAR(36) NULL,
    `name` VARCHAR(120) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `sent_at` DATETIME(3) NULL,

    UNIQUE INDEX `campaign_recipients_campaign_id_phone_key`(`campaign_id`, `phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `orders_store_id_campaign_idx` ON `orders`(`store_id`, `campaign`);

-- AddForeignKey
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `campaign_recipients` ADD CONSTRAINT `campaign_recipients_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

