import { customType } from 'drizzle-orm/sqlite-core';

// SQLite INTEGER columns store REAL values verbatim when written as floats
// (for example legacy Jellyfin/Emby RunTimeTicks / 10_000). Floor on both
// read and write so the app always sees whole milliseconds without requiring
// a SQL migration yet.
export const wholeMs = customType<{ data: number; driverData: number }>({
  dataType() {
    return 'integer';
  },
  fromDriver(value: number): number {
    return Math.floor(value);
  },
  toDriver(value: number): number {
    return Math.floor(value);
  },
});
