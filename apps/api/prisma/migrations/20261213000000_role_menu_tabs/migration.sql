-- Menu tabs each role hides (ids from MENU_TABS in @tsm/shared). Empty: the role shows every tab its permissions open.
ALTER TABLE "roles" ADD COLUMN "hiddenTabs" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
