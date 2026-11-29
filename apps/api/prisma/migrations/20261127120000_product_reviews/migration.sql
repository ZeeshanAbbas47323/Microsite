-- CreateTable
CREATE TABLE `product_reviews` (
    `id` CHAR(36) NOT NULL,
    `store_id` CHAR(36) NOT NULL,
    `getorio_tenant_id` VARCHAR(64) NOT NULL,
    `getorio_product_id` VARCHAR(64) NOT NULL,
    `product_name` VARCHAR(200) NOT NULL,
    `rating` TINYINT NOT NULL,
    `title` VARCHAR(100) NULL,
    `body` VARCHAR(2000) NOT NULL,
    `author_name` VARCHAR(60) NOT NULL,
    `author_phone` VARCHAR(20) NULL,
    `customer_id` CHAR(36) NULL,
    `order_id` CHAR(36) NULL,
    `verified` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('pending', 'published', 'hidden') NOT NULL DEFAULT 'pending',
    `reply` VARCHAR(1000) NULL,
    `replied_at` DATETIME(3) NULL,
    `published_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `product_reviews_store_id_getorio_product_id_status_created_a_idx`(`store_id`, `getorio_product_id`, `status`, `created_at`),
    INDEX `product_reviews_store_id_status_created_at_idx`(`store_id`, `status`, `created_at`),
    INDEX `product_reviews_store_id_created_at_idx`(`store_id`, `created_at`),
    INDEX `product_reviews_customer_id_idx`(`customer_id`),
    INDEX `product_reviews_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `product_reviews` ADD CONSTRAINT `product_reviews_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_reviews` ADD CONSTRAINT `product_reviews_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_reviews` ADD CONSTRAINT `product_reviews_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

