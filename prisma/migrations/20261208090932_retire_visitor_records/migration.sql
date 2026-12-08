/*
  Warnings:

  - You are about to drop the column `firstLoginAt` on the `user` table. All the data in the column will be lost.
  - You are about to drop the column `lastLoginAt` on the `user` table. All the data in the column will be lost.
  - You are about to drop the `ArticleVisit` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `ProjectVisit` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "ArticleVisit" DROP CONSTRAINT "ArticleVisit_articleId_fkey";

-- DropForeignKey
ALTER TABLE "ArticleVisit" DROP CONSTRAINT "ArticleVisit_visitorId_fkey";

-- DropForeignKey
ALTER TABLE "ProjectVisit" DROP CONSTRAINT "ProjectVisit_projectId_fkey";

-- DropForeignKey
ALTER TABLE "ProjectVisit" DROP CONSTRAINT "ProjectVisit_visitorId_fkey";

-- AlterTable
ALTER TABLE "user" DROP COLUMN "firstLoginAt",
DROP COLUMN "lastLoginAt";

-- DropTable
DROP TABLE "ArticleVisit";

-- DropTable
DROP TABLE "ProjectVisit";
