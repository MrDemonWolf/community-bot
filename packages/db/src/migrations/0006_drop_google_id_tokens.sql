-- Sign-in uses the Google redirect flow. A stored ID token can mint a session for up to an hour, so drop any already saved.
UPDATE "account" SET "id_token" = NULL WHERE "id_token" IS NOT NULL;
