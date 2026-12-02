-- AlterTable
ALTER TABLE "SiteSetting" ADD COLUMN     "heroIntroductionEn" TEXT;

UPDATE "SiteSetting" SET "heroIntroductionEn" = "heroIntroduction";
