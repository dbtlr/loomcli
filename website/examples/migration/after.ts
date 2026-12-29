import { stations } from './trains.ts';

const [command] = process.argv.slice(2);

switch (command) {
  case 'arrivals': {
    const { rail } = await import('./arrivals.ts');
    await rail.run();
    break;
  }
  case 'stations':
    console.log(stations.join('\n'));
    break;
  case undefined:
  case '--help':
    console.log(
      'Usage: rail <command>\n\n  arrivals  List arriving trains\n  stations  List stations',
    );
    break;
  default:
    console.error('rail: unknown command');
    process.exitCode = 2;
}
