BEGIN;
DELETE FROM "ArticleVisit" WHERE "lastVisitedAt" < NOW() - INTERVAL '24 months';
DELETE FROM "ProjectVisit" WHERE "lastVisitedAt" < NOW() - INTERVAL '24 months';
COMMIT;
