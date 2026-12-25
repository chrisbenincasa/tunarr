import { sortBy } from 'lodash-es';
import crypto from 'node:crypto';
import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';
import type { Canonicalizer } from './Canonicalizer.ts';

type DirentAndStats = {
  dirent: Dirent;
  stats: Stats;
};

export type FolderAndContents = {
  folderName: string;
  folderStats: Stats;
  contents: DirentAndStats[];
};

export class LocalFolderCanonicalizer
  implements Canonicalizer<FolderAndContents>
{
  getCanonicalId(t: FolderAndContents): string {
    const sha = crypto.createHash('sha1');
    sha.update(t.folderName);
    sha.update(t.folderStats.mtimeMs.toString());
    // Key each entry by its path inside the folder, so equal names in different
    // subfolders stay distinct. For direct children this is just the name.
    const entries = t.contents.map(({ dirent, stats }) => ({
      key: path.relative(
        t.folderName,
        path.join(dirent.parentPath, dirent.name),
      ),
      stats,
    }));
    for (const { key, stats } of sortBy(entries, ({ key }) => key)) {
      sha.update(key);
      sha.update(stats.mtimeMs.toString());
    }
    return sha.digest('hex');
  }
}
