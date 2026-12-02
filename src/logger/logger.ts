import { normalizePath, TFile } from "obsidian";
import type InitiativeTracker from "../main";
import type { Creature } from "../utils/creature";

import { tracker } from "src/tracker/stores/tracker";
import type { UpdateLogMessage } from "./logger.types";

export interface LogState {
    name?: string;
    players: Creature[];
    creatures: Creature[];
    round: number;
}

export default class Logger {
    public async setLogFile(logFile: string) {
        this.logFile = logFile;
        this.logging = true;

        await this.setFile();
    }
    public getLogFile() {
        return this.logFile ? normalizePath(this.logFile) : "";
    }
    private logFile: string;
    async setFile() {
        const file = (await this.adapter.exists(normalizePath(this.logFile)))
            ? await this.vault.getAbstractFileByPath(
                  normalizePath(this.logFile)
              )
            : await this.vault.create(this.logFile, ``);

        if (file instanceof TFile) {
            this.file = file;
        }
    }
    getFile(): TFile {
        return this.file;
    }
    private file: TFile;
    constructor(public plugin: InitiativeTracker) {}
    get enabled() {
        return this.plugin.data.logging;
    }
    get folder() {
        return this.plugin.data.logFolder;
    }
    get vault() {
        return this.plugin.app.vault;
    }
    get adapter() {
        return this.plugin.app.vault.adapter;
    }
    logging = false;
    async new(logFile: string): Promise<void>;
    async new(state: LogState): Promise<void>;
    async new(param: string | LogState) {
        if (!this.enabled) return;

        if (typeof param == "string") {
            await this.setLogFile(param);
        } else {
            await this.setLogFile(
                `${this.folder}/${Date.now()} - ${param.name ?? "Combat"}.md`
            );
            this.resetStats();
            await this.log(
                `> [!abstract] ${param.name ?? "Combat"}\n> Started ${new Date().toLocaleString()} · ${param.players.length} players vs ${param.creatures.length} creatures\n`
            );
            await this.log("## Players");
            await this.writeTable(param.players);
            await this.log("\n## Creatures");
            await this.writeTable(param.creatures);

            await this.log("\n## Combat Log");
            await this.startRound(1, false);
            const first = tracker.getOrderedCreatures()[0];
            if (first) this.startTurn(first.getName(), first.player);
        }
    }
    private async writeTable(creatures: Creature[]) {
        await this.log("| Name | Initiative | HP | Statuses |");
        await this.log("| --- | :-: | :-: | :-: |");
        for (const creature of [...creatures].sort(
            (a, b) => b.initiative - a.initiative
        )) {
            const statuses = creature.status.size
                ? [...creature.status].map((c) => c.name).join(", ")
                : "-";
            await this.log(
                `| ${creature.getName().replace("|", "\\|")} | ${
                    creature.initiative
                } | ${creature.hp ? `${creature.hp}/${creature.max}` : "-"} | ${statuses.replace("|", "\\|")} |`
            );
        }
    }

    /** Writes are queued so lines always land in the order they were logged. */
    private queue: Promise<unknown> = Promise.resolve();
    async log(...msg: string[]) {
        const text = `${msg.join(" ")}\n`;
        const run = this.queue.then(() => this.write(text));
        this.queue = run.catch(() => {});
        return run;
    }
    private async write(text: string) {
        if (!this.enabled) return;
        if (!this.file) return;
        if (!(await this.adapter.exists(this.logFile))) {
            await this.setLogFile(this.logFile);
        }
        await this.vault.append(this.file, text);
    }
    public join(strings: string[], joiner: string = "and") {
        if (strings.length == 1) {
            return strings[0];
        }
        return `${strings.slice(0, -1).join(", ")} ${joiner} ${strings.slice(
            -1
        )}`;
    }

    /** ---- Structure: rounds and turns ---- */
    private pendingTurn: string | null = null;
    private actor: { name: string; player: boolean } | null = null;
    private roundNumber = 1;

    /** A new round heading. Also writes the recap of the round that just ended. */
    startRound(round: number, recap = true) {
        if (recap) this.writeRoundRecap();
        this.roundNumber = round;
        this.roundStats = this.freshRound();
        this.pendingTurn = null;
        return this.log(`\n### Round ${round}`);
    }
    /** Turn headings are lazy: only written if something happens during the turn. */
    startTurn(name: string, player: boolean) {
        this.actor = { name, player };
        this.pendingTurn = `${player ? "🟢" : "🔴"} ${name}`;
    }
    /** One bullet under the current turn. */
    logEvent(text: string) {
        return this.emit([`- ${text}`]);
    }
    /** A free-standing italic note (combat paused/resumed). */
    logNote(text: string) {
        return this.log(`\n*${text}*`);
    }
    private emit(lines: string[]) {
        if (!lines.length) return;
        const out: string[] = [];
        if (this.pendingTurn) {
            out.push(`\n#### ${this.pendingTurn}`);
            this.pendingTurn = null;
        }
        out.push(...lines);
        return this.log(out.join("\n"));
    }

    /** ---- Stats for recaps ---- */
    private totals = new Map<
        string,
        { dealt: number; effective: number; downed: number }
    >();
    private freshRound() {
        return {
            partyTaken: 0,
            partyEffective: 0,
            enemyTaken: 0,
            enemyEffective: 0,
            down: [] as string[]
        };
    }
    private roundStats = this.freshRound();
    private resetStats() {
        this.totals.clear();
        this.roundStats = this.freshRound();
        this.roundNumber = 1;
        this.pendingTurn = null;
        this.actor = null;
    }
    private writeRoundRecap() {
        const r = this.roundStats;
        if (!r.partyTaken && !r.enemyTaken && !r.down.length) return;
        const lines = [`\n> [!summary] Round ${this.roundNumber} recap`];
        const dmg: string[] = [];
        if (r.enemyTaken)
            dmg.push(
                `🔴 Enemies took **${r.enemyEffective}**${r.enemyTaken > r.enemyEffective ? ` (+${r.enemyTaken - r.enemyEffective} overkill)` : ""}`
            );
        if (r.partyTaken)
            dmg.push(
                `🟢 Party took **${r.partyEffective}**${r.partyTaken > r.partyEffective ? ` (+${r.partyTaken - r.partyEffective} overkill)` : ""}`
            );
        if (dmg.length) lines.push(`> ${dmg.join(" · ")}`);
        if (r.down.length) lines.push(`> ☠️ Down: ${r.down.join(", ")}`);
        this.log(lines.join("\n"));
    }
    /** Overall recap, written when combat is stopped. */
    recap() {
        if (!this.totals.size) return;
        const rows = [...this.totals.entries()].sort(
            (a, b) => b[1].effective - a[1].effective
        );
        const lines = [
            `\n> [!success] Combat recap · ${this.roundNumber} round${this.roundNumber == 1 ? "" : "s"}`,
            "> | Creature | Damage dealt | Overkill | Downed |",
            "> | --- | --: | --: | --: |",
            ...rows.map(
                ([name, t]) =>
                    `> | ${name.replace("|", "\\|")} | ${t.effective} | ${
                        t.dealt - t.effective
                    } | ${t.downed} |`
            )
        ];
        this.log(lines.join("\n"));
    }

    /** ---- Damage helpers ---- */
    private isHpDamage(message: UpdateLogMessage) {
        return (
            message.hp != null &&
            message.hp < 0 &&
            !message.temp &&
            !message.max &&
            typeof message.before === "number"
        );
    }
    private tally(hit: UpdateLogMessage) {
        const dealt = -hit.hp!;
        const before = hit.before!;
        // No max HP means HP isn't tracked (e.g. PCs): don't guess overkill or "down".
        const tracked = !!hit.maxHp;
        const effective = tracked
            ? Math.min(dealt, Math.max(before, 0))
            : dealt;
        const down = tracked && before > 0 && dealt >= before;
        const who = this.actor?.name ?? "Unknown";
        const t = this.totals.get(who) ?? {
            dealt: 0,
            effective: 0,
            downed: 0
        };
        t.dealt += dealt;
        t.effective += effective;
        if (down) t.downed++;
        this.totals.set(who, t);
        if (hit.player) {
            this.roundStats.partyTaken += dealt;
            this.roundStats.partyEffective += effective;
        } else {
            this.roundStats.enemyTaken += dealt;
            this.roundStats.enemyEffective += effective;
        }
        if (down) this.roundStats.down.push(hit.name);
        return { dealt, effective, overkill: dealt - effective, down };
    }
    private hitText(
        hit: UpdateLogMessage,
        r: { effective: number; overkill: number; down: boolean }
    ) {
        const before = hit.before!;
        const max = hit.maxHp ? `/${hit.maxHp}` : "";
        if (!hit.maxHp) return `**${hit.name}** −${r.effective}`;
        let text = `${r.down ? "☠️ " : ""}**${hit.name}** −${r.effective}`;
        if (r.overkill > 0) text += ` (+${r.overkill} overkill)`;
        if (r.down) text += " → down";
        else if (before <= 0) text += " → already down";
        else {
            const after = before - r.effective;
            const bloodied =
                hit.maxHp && after <= hit.maxHp / 2 ? " 🩸" : "";
            text += ` → ${after}${max}${bloodied}`;
        }
        return text;
    }

    logUpdate(messages: UpdateLogMessage[]) {
        const lines: string[] = [];
        const hits = messages.filter((m) => this.isHpDamage(m));
        const results = new Map(hits.map((h) => [h, this.tally(h)]));
        const grouped = hits.length > 1;

        for (const m of messages) {
            const max = m.maxHp ? `/${m.maxHp}` : "";
            if (m.hp) {
                if (m.temp) {
                    lines.push(`- 🛡️ **${m.name}** +${-m.hp} temp HP`);
                } else if (m.max) {
                    lines.push(
                        m.hp < 0
                            ? `- 💔 **${m.name}** −${-m.hp} max HP${m.unc ? " ☠️ died" : ""}`
                            : `- 💚 **${m.name}** +${m.hp} max HP`
                    );
                } else if (m.hp < 0) {
                    const r = results.get(m);
                    if (r && !grouped)
                        lines.push(`- 🗡️ ${this.hitText(m, r)}`);
                } else if (m.hp > 0) {
                    const after =
                        typeof m.before === "number" && m.maxHp
                            ? ` → ${Math.min(m.before + m.hp, m.maxHp)}${max}`
                            : "";
                    lines.push(`- 💚 **${m.name}** healed +${m.hp}${after}`);
                }
            }
            if (m.ac) {
                lines.push(
                    m.ac_add
                        ? `- 🛡️ **${m.name}** AC ${m.ac}`
                        : `- 🛡️ **${m.name}** AC set to ${m.ac}`
                );
            }
            if (m.status) {
                lines.push(
                    m.saved
                        ? `- 🧠 **${m.name}** saved against ${m.status.join(", ")}`
                        : `- ✨ **${m.name}** is now ${m.status.join(", ")}`
                );
            }
            if (m.remove_status) {
                lines.push(
                    `- 🧹 **${m.name}** no longer ${m.remove_status.join(", ")}`
                );
            }
        }

        if (grouped) {
            let overkill = 0;
            let effective = 0;
            let down = 0;
            for (const r of results.values()) {
                overkill += r.overkill;
                effective += r.effective;
                if (r.down) down++;
            }
            lines.push(
                `\n> [!danger]- 🗡️ ${hits.length} targets took **${effective}**${overkill ? ` (+${overkill} overkill)` : ""}${
                    down ? ` · ☠️ ${down} down` : ""
                }`
            );
            for (const h of hits) {
                lines.push(`> - ${this.hitText(h, results.get(h)!)}`);
            }
        }
        this.emit(lines);
    }
}
