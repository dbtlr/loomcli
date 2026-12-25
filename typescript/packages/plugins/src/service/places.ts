/*
 * Where a system service lives on each platform. The service plugin always reads the real places;
 * a test gives the Command group others, so it needs no root and touches no system folder.
 */

/** One platform's folders for a system service, and who may change them. */
interface SystemPlaces {
  /** The folder of the manager's own units. */
  readonly units: string;
  /** The platform's log folder, which holds a folder for each application. */
  readonly logs: string;
  /** The folder of every application's installation record for a system service. */
  readonly records: string;
  /** The user ID whose files only root can change. */
  readonly owner: number;
  /** The folder a walk judges first; the folders above it are taken as they are. */
  readonly start: string;
}

/** The places by the platform's manager. */
type PlacesByManager = Readonly<Record<'launchd' | 'systemd', SystemPlaces>>;

const root = 0;

const systemPlaces: PlacesByManager = {
  launchd: {
    logs: '/Library/Logs',
    owner: root,
    records: '/Library/Application Support/loomcli',
    start: '/',
    units: '/Library/LaunchDaemons',
  },
  systemd: {
    logs: '/var/log',
    owner: root,
    records: '/var/lib/loomcli',
    start: '/',
    units: '/etc/systemd/system',
  },
};

export type { PlacesByManager, SystemPlaces };
export { root, systemPlaces };
