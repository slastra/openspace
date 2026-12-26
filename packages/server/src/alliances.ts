import {
  type AllyNewsEvent,
  type ArenaState,
  type GameEvent,
  INVITE_AGAIN_MS,
  INVITE_MS,
  MAX_ALLIANCE,
  type Player,
  TRUCE_MS,
  alliesOf,
  isPilot,
  lookupCombatant,
  teamOf,
} from "@openspace/shared";

export interface AllianceHost {
  state: ArenaState;
  lastAttackerByVictim: Map<string, string>;
  tell(playerId: string, event: GameEvent): void;
}

interface Invite {
  from: string;
  to: string;
  until: number;
}

interface Truce {
  a: string;
  b: string;
  until: number;
}

/** Ticks between two reports of where allies are. */
const WHERE_TICKS = 10;

/**
 * Who flies with whom. A pilot invites another, who answers; what being allied
 * means is up to `areAllies` and `isSpared` (shared/combat.ts), which go by the
 * fields written here.
 */
export class Alliances {
  private invites: Invite[] = [];
  private truces: Truce[] = [];
  /** "asker asked" → server time from which they may be asked again. */
  private readonly refusals = new Map<string, number>();
  private created = 0;
  private ticks = 0;

  constructor(private readonly host: AllianceHost) {}

  invite(from: string, to: string) {
    const { players, serverTime } = this.host.state;
    const asker = players.get(from);
    const asked = players.get(to);
    if (!asker || !asked || from === to || !isPilot(from) || !isPilot(to) || asked.alliance) return;
    // They asked first: this is a yes.
    if (this.invites.some((i) => i.from === to && i.to === from)) return this.answer(from, to, true);
    const group = this.groupOf(from);
    if (group.length >= MAX_ALLIANCE) return this.news(from, "full", asker);
    if ((this.refusals.get(`${from} ${to}`) ?? 0) > serverTime) return this.news(from, "declined", asked);
    if (this.invites.some((i) => i.to === to && group.includes(i.from))) return;
    const until = serverTime + INVITE_MS;
    this.invites.push({ from, to, until });
    this.host.tell(to, { kind: "ally-invited", id: from, name: asker.name, color: asker.color, until });
  }

  /** `id` says yes or no to what `from` asked. */
  answer(id: string, from: string, accept: boolean) {
    const { players, serverTime } = this.host.state;
    const invite = this.invites.find((i) => i.from === from && i.to === id);
    const me = players.get(id);
    const asker = players.get(from);
    if (!invite || !me || !asker) return;
    this.invites = this.invites.filter((i) => i !== invite);
    if (!accept) {
      for (const member of this.groupOf(from)) this.refusals.set(`${member} ${id}`, serverTime + INVITE_AGAIN_MS);
      return this.news(from, "declined", me);
    }
    if (me.alliance) return;
    if (this.groupOf(from).length >= MAX_ALLIANCE) return this.news(id, "full", asker);
    asker.alliance ||= `t${++this.created}`;
    me.alliance = asker.alliance;
    this.invites = this.invites.filter((i) => i.to !== id && i.to !== from);
    const group = this.groupOf(id);
    this.makePeace(group);
    for (const member of group) {
      if (member !== id) this.news(member, "joined", me);
    }
    this.news(id, "joined", asker);
  }

  leave(id: string) {
    const me = this.host.state.players.get(id);
    if (!me?.alliance) return;
    const rest = alliesOf(this.host.state, id);
    const until = this.host.state.serverTime + TRUCE_MS;
    for (const other of rest) this.truces.push({ a: id, b: other, until });
    this.part(me, rest);
    this.news(id, "left", me);
    this.writeTruces();
  }

  /** `id` is leaving the game. */
  remove(id: string) {
    const me = this.host.state.players.get(id);
    if (me?.alliance) this.part(me, alliesOf(this.host.state, id));
    this.invites = this.invites.filter((i) => i.from !== id && i.to !== id);
    this.truces = this.truces.filter((t) => t.a !== id && t.b !== id);
    for (const pair of this.refusals.keys()) if (pair.split(" ").includes(id)) this.refusals.delete(pair);
    this.writeTruces();
  }

  update() {
    const { players, serverTime } = this.host.state;
    const late = this.invites.filter((i) => serverTime >= i.until);
    if (late.length > 0) {
      this.invites = this.invites.filter((i) => serverTime < i.until);
      for (const { from, to } of late) {
        const asked = players.get(to);
        if (asked) this.news(from, "expired", asked);
      }
    }
    if (this.truces.some((t) => serverTime >= t.until)) {
      this.truces = this.truces.filter((t) => serverTime < t.until);
      this.writeTruces();
    }
    for (const [pair, until] of this.refusals) if (serverTime >= until) this.refusals.delete(pair);
    if (++this.ticks % WHERE_TICKS === 0) this.tellWhere();
  }

  /** Allies are mostly out of each other's view. */
  private tellWhere() {
    const { players } = this.host.state;
    for (const p of players.values()) {
      if (!p.alliance) continue;
      const allies = alliesOf(this.host.state, p.id).map((id) => {
        const { x, y, hp, maxHp } = players.get(id)!;
        return { id, x: Math.round(x), y: Math.round(y), hp: Math.max(0, hp), maxHp };
      });
      this.host.tell(p.id, { kind: "ally-where", allies });
    }
  }

  /** `id` and whoever flies with them. */
  private groupOf(id: string): string[] {
    return [id, ...alliesOf(this.host.state, id)];
  }

  private part(me: Player, rest: string[]) {
    me.alliance = "";
    // One ship is no alliance.
    if (rest.length === 1) this.host.state.players.get(rest[0]!)!.alliance = "";
    for (const other of rest) this.news(other, rest.length === 1 ? "over" : "left", me);
  }

  /** Whatever they were doing to each other until now stops. */
  private makePeace(group: string[]) {
    const { state, lastAttackerByVictim } = this.host;
    const ofGroup = (targetId: string) => {
      const target = targetId ? lookupCombatant(state, targetId) : null;
      return target !== null && group.includes(teamOf(target));
    };
    this.truces = this.truces.filter((t) => !(group.includes(t.a) && group.includes(t.b)));
    this.writeTruces();
    for (const id of group) {
      const p = state.players.get(id)!;
      if (ofGroup(p.focusTargetId)) p.focusTargetId = "";
    }
    for (const armed of [...state.units.values(), ...state.modules.values()]) {
      if (group.includes(armed.ownerId) && ofGroup(armed.targetId)) armed.targetId = "";
    }
    for (const [victim, attacker] of lastAttackerByVictim) {
      if (group.includes(attacker) && ofGroup(victim)) lastAttackerByVictim.delete(victim);
    }
  }

  private writeTruces() {
    for (const p of this.host.state.players.values()) {
      const others = this.truces.flatMap((t) => (t.a === p.id ? [t.b] : t.b === p.id ? [t.a] : []));
      p.truces = others.join(" ");
    }
  }

  private news(to: string, news: AllyNewsEvent["news"], about: Player) {
    this.host.tell(to, { kind: "ally-news", news, id: about.id, name: about.name, color: about.color });
  }
}
