/*
 * How a run's open progress lines share the terminal's height.
 * Each open line, a task included, keeps its
 * own row, the rows left are divided among the lines that have a log, and the rows the log rows
 * leave are divided among the trees that show finished tasks' end lines. Each tree draws as one
 * frame, which reads the height at each frame it builds and draws the smaller of each share and
 * the rows the others' latest frames leave, so the stack never grows taller than the terminal.
 */
import type { Out, Region } from '@loomcli/core';

/**
 * Each line's share of `budget` log rows, in opening order: equal shares, none above its need, the
 * rows a line does not need going to the others, and a remainder that cannot be divided equally
 * going one row each to the lines that opened first. A budget of 0 or less gives every line none.
 */
function logShares(budget: number, needs: readonly number[]): number[] {
  const shares = needs.map(() => 0);
  let left = budget;
  let wanting = needs.flatMap((need, index) => (need > 0 ? [index] : []));
  while (left > 0 && wanting.length > 0) {
    const each = Math.floor(left / wanting.length);
    if (each === 0) {
      // Fewer rows are left than lines that want one, so the lines that opened first take them.
      for (const index of wanting.slice(0, left)) {
        shares[index] = (shares[index] ?? 0) + 1;
      }
      return shares;
    }
    for (const index of wanting) {
      const share = shares[index] ?? 0;
      const given = Math.min(each, (needs[index] ?? 0) - share);
      shares[index] = share + given;
      left -= given;
    }
    wanting = wanting.filter((index) => (shares[index] ?? 0) < (needs[index] ?? 0));
  }
  return shares;
}

/** The terminal facts a line reads its height from: the run's stderr. */
interface Terminal {
  readonly rows: number | undefined;
}

/** The rows one terminal holds, or `undefined` when its height is unknown or not above 0. */
function heightOf(terminal: Terminal): number | undefined {
  const rows = terminal.rows;
  return rows === undefined || !(rows > 0) ? undefined : rows;
}

/** What the shared height asks of one tree: to draw again, and to draw what still waits. */
interface TreeRows {
  /** Draws the tree's frame again, at its shares under the same rule. */
  readonly redraw: () => void;
  /** Draws the tree's frame when an open, an update, or an end still waits for the frame timer. */
  readonly catchUp: () => void;
}

/** The open lines and the trees that draw on one terminal, each in opening order. */
interface Registry {
  readonly terminal: Terminal;
  readonly seats: Seat[];
  readonly trees: TreePlace[];
}

/**
 * The rows the open lines take for their own: for each tree, the lines that run, or the lines its
 * latest frame drew when those are more, because a task that has ended keeps its row on the screen
 * until its tree draws, and a task opened since then takes that row at the same frame.
 */
function lineRows(registry: Registry): number {
  return registry.trees.reduce((sum, tree) => sum + Math.max(tree.running, tree.lines), 0);
}

/** The log rows on the screen: those of the running lines, and those ended tasks still show. */
function loggedRows(registry: Registry): number {
  return (
    registry.seats.reduce((sum, seat) => sum + seat.drawn, 0) +
    registry.trees.reduce((sum, tree) => sum + tree.endedLogs, 0)
  );
}

/** The rows every tree takes: its lines' own, its log rows, and its finished rows. */
function takenRows(registry: Registry): number {
  const finished = registry.trees.reduce((sum, tree) => sum + tree.drawn, 0);
  return lineRows(registry) + loggedRows(registry) + finished;
}

/** The rows the other trees' latest frames drew for their finished rows. */
function othersFinished(registry: Registry, own: TreePlace): number {
  return registry.trees.reduce((sum, other) => (other === own ? sum : sum + other.drawn), 0);
}

/** One open line's place among the lines that draw on one terminal: a tree's root or a running task. */
class Seat {
  /** The log rows this line drew in its latest frame. */
  drawn = 0;
  readonly tree: TreePlace;
  readonly need: () => number;
  readonly #registry: Registry;

  constructor(registry: Registry, tree: TreePlace, need: () => number) {
    this.#registry = registry;
    this.tree = tree;
    this.need = need;
  }

  /**
   * The log rows this line draws at the frame its tree builds, of the `need` its log has: up to
   * `need` where the height is unknown, and otherwise the smaller of its share and what is left of
   * the rows after each line's own row, the log rows the other lines drew, and the finished rows the
   * other trees drew. It notes them as drawn.
   */
  fit(need: number): number {
    const rows = heightOf(this.#registry.terminal);
    if (rows === undefined) {
      this.drawn = need;
      return need;
    }
    const { seats } = this.#registry;
    const budget = rows - lineRows(this.#registry);
    const shares = logShares(
      budget,
      seats.map((other) => (other === this ? need : other.need())),
    );
    const others = loggedRows(this.#registry) - this.drawn;
    const left = budget - others - othersFinished(this.#registry, this.tree);
    this.drawn = Math.max(0, Math.min(shares[seats.indexOf(this)] ?? 0, left));
    return this.drawn;
  }

  /**
   * Takes this line out of the lines that share, at its end or its region's close. The rows its
   * tree's latest frame drew for it stay counted until the tree draws again.
   */
  leave(): void {
    const index = this.#registry.seats.indexOf(this);
    if (index !== -1) {
      this.#registry.seats.splice(index, 1);
      this.tree.running -= 1;
      this.tree.endedLogs += this.drawn;
    }
  }
}

/** One tree's place among the trees that draw on one terminal, and the lines it seats. */
class TreePlace {
  /** The finished rows this tree drew in its latest frame. */
  drawn = 0;
  /** The finished rows this tree had to show at its latest frame. */
  need = 0;
  /** The lines of this tree that run. */
  running = 0;
  /** The lines this tree drew as running in its latest frame. */
  lines = 0;
  /** The log rows on the screen of tasks that have ended since this tree's latest frame. */
  endedLogs = 0;
  readonly tree: TreeRows;
  readonly #registry: Registry;

  constructor(registry: Registry, tree: TreeRows) {
    this.#registry = registry;
    this.tree = tree;
  }

  /**
   * The rows the tree still holds for tasks that have ended, which its next frame gives up: their
   * log rows, and their own rows that no task opened since has taken.
   */
  spare(): number {
    return Math.max(0, this.lines - this.running) + this.endedLogs;
  }

  /**
   * Seats a line of this tree that opens live. A line adds its own row before the others' next
   * frames, so when the stack has no row left for it, trees draw again before this one draws the
   * line's first frame. First come the other trees with rows to spare, which cost no line anything,
   * in the order the roots opened, and then this tree, when the stack fits without its own spare
   * rows. If that leaves no row, each other tree that draws log rows or finished rows follows, in
   * the order the roots opened.
   */
  seat(need: () => number): Seat {
    const registry = this.#registry;
    const opened = new Seat(registry, this, need);
    registry.seats.push(opened);
    this.running += 1;
    const rows = heightOf(registry.terminal);
    if (rows === undefined || takenRows(registry) <= rows) {
      return opened;
    }
    const others = registry.trees.filter((other) => other !== this);
    for (const other of others.filter((tree) => tree.spare() > 0)) {
      other.tree.redraw();
    }
    if (this.spare() > 0 && takenRows(registry) - this.spare() <= rows) {
      this.tree.redraw();
    }
    if (takenRows(registry) > rows) {
      const drawing = others.filter(
        (other) =>
          other.drawn > 0 || registry.seats.some((seat) => seat.tree === other && seat.drawn > 0),
      );
      for (const other of drawing) {
        other.tree.redraw();
      }
    }
    return opened;
  }

  /**
   * The finished rows this tree draws at the frame it builds, of the `need` it has, once its lines
   * have fitted their log rows: up to `need` where the height is unknown, and otherwise the smaller
   * of its share of the rows the log rows leave and what is left of the rows after each line's own
   * row, the log rows every line drew, and the finished rows the other trees drew. It notes them as
   * drawn.
   */
  fit(need: number): number {
    this.need = need;
    const rows = heightOf(this.#registry.terminal);
    if (rows === undefined) {
      this.drawn = need;
      return need;
    }
    const { trees, seats } = this.#registry;
    const budget = rows - lineRows(this.#registry);
    const logged = logShares(
      budget,
      seats.map((seat) => seat.need()),
    ).reduce((sum, share) => sum + share, 0);
    const shares = logShares(
      budget - logged,
      trees.map((other) => other.need),
    );
    const left = budget - loggedRows(this.#registry) - othersFinished(this.#registry, this);
    this.drawn = Math.max(0, Math.min(shares[trees.indexOf(this)] ?? 0, left));
    return this.drawn;
  }

  /**
   * Notes that the tree builds its next frame, which draws the lines that run now and gives up the
   * rows of the tasks that have ended.
   */
  settle(): void {
    this.lines = this.running;
    this.endedLogs = 0;
  }

  /** Takes this tree out of the trees that share, at its root's end or its region's close. */
  leave(): void {
    const index = this.#registry.trees.indexOf(this);
    if (index !== -1) {
      this.#registry.trees.splice(index, 1);
    }
    for (const seat of this.#registry.seats.filter((open) => open.tree === this)) {
      seat.leave();
    }
  }
}

/** The open lines and trees of each terminal, held weakly by the run's stderr facts. */
const registries = new WeakMap<Terminal, Registry>();

/** A tree whose root opens live joins the trees that draw on its terminal, and takes its place. */
function joinTree(terminal: Terminal, tree: TreeRows): TreePlace {
  const registry = registries.get(terminal) ?? { seats: [], terminal, trees: [] };
  registries.set(terminal, registry);
  const placed = new TreePlace(registry, tree);
  registry.trees.push(placed);
  return placed;
}

/** Draws every tree on the terminal whose newest lines still wait for its frame timer. */
function catchUpTrees(terminal: Terminal): void {
  for (const place of registries.get(terminal)?.trees ?? []) {
    place.tree.catchUp();
  }
}

/**
 * Opens a question's region. Core holds every other frame still while a question is open, so each
 * tree whose newest lines wait for its frame timer draws them as the question is asked and as it
 * closes.
 */
function questionRegion(context: {
  readonly host: { readonly terminal: { readonly stderr: Terminal } };
  readonly out: Pick<Out, 'region'>;
}): Region {
  const { stderr } = context.host.terminal;
  catchUpTrees(stderr);
  const region = context.out.region({ input: true });
  // A question that waited its turn opens as this one closes, and holds the frames again.
  region.signal.addEventListener(
    'abort',
    () => {
      catchUpTrees(stderr);
    },
    { once: true },
  );
  return region;
}

export { logShares, joinTree, questionRegion };
export type { TreePlace, Seat };
