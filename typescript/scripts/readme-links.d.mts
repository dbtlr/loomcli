/** The manifest fields that name a package's release tag. */
interface ReleasedPackage {
  readonly name: string;
  readonly version: string;
}

export function pinLinks(text: string, manifest: ReleasedPackage): string;
export function unpinLinks(text: string, manifest: ReleasedPackage): string;
export function repositoryLinks(text: string): string[];
