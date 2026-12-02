
export interface UpdateLogMessage {
    name: string;
    hp: number | null;
    /** Creature HP right before this update was applied (used for overkill). */
    before?: number;
    /** Creature's maximum HP. */
    maxHp?: number;
    /** Whether the creature is a player. */
    player?: boolean;
    temp: boolean;
    status: string[] | null;
    remove_status: string[] | null;
    max: boolean;
    saved: boolean;
    unc: boolean;
    ac: string;
    ac_add: boolean;
}
