import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAddPlayer } from "@/lib/svs/data";
import {
  SLOTS,
  activityDay,
  daysFor,
  type DayKey,
  type MondayActivity,
  type Submission,
} from "@/lib/svs/types";

/** State is keyed by activity (as in Submission), not by the weekday it falls on in the period. */
type ActivityForm = { requested: boolean; slots: string[]; amounts: Record<string, string> };
type ActivityForms = Record<DayKey, ActivityForm>;

const AMOUNTS = {
  monday: [
    { key: "mon_normal_fc", label: "Fire crystals" },
    { key: "mon_refined_fc", label: "Refined fire crystals" },
    { key: "mon_speedup_days", label: "Speedups (days)" },
  ],
  tuesday: [
    { key: "tue_shards", label: "Fire crystal shards" },
    { key: "tue_speedup_days", label: "Speedups (days)" },
  ],
  thursday: [{ key: "thu_speedup_days", label: "Speedups (days)" }],
} as const;

const emptyActivity = (): ActivityForm => ({ requested: false, slots: [], amounts: {} });
const emptyForms = (): ActivityForms => ({
  monday: emptyActivity(),
  tuesday: emptyActivity(),
  thursday: emptyActivity(),
});

const inputClass =
  "w-full bg-panel2 ring-1 ring-line rounded-md px-2.5 py-1.5 text-xs outline-none focus:ring-primary/60";

export function AddPlayerDialog({
  open,
  onClose,
  alliances,
  mondayActivity,
}: {
  open: boolean;
  onClose: () => void;
  alliances: string[];
  mondayActivity?: MondayActivity | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-panel border-line text-fg max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="tracking-tight">Add player</DialogTitle>
          <DialogDescription className="text-xs text-mut">
            Adds a sign-up to the current period and gives them free slots among their times. Nobody
            already scheduled is moved. Importing a CSV later replaces all players, including this
            one.
          </DialogDescription>
        </DialogHeader>
        <AddPlayerForm alliances={alliances} mondayActivity={mondayActivity} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted only while the dialog is open, so every opening starts with a blank form. */
function AddPlayerForm({
  alliances,
  mondayActivity,
  onClose,
}: {
  alliances: string[];
  mondayActivity?: MondayActivity | undefined;
  onClose: () => void;
}) {
  const addPlayer = useAddPlayer();
  const [name, setName] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [alliance, setAlliance] = useState("");
  const [comment, setComment] = useState("");
  const [forms, setForms] = useState<ActivityForms>(emptyForms);
  const [error, setError] = useState("");

  const days = useMemo(
    () => daysFor(mondayActivity).map((d) => ({ ...d, activity: activityDay(d.key, mondayActivity) })),
    [mondayActivity],
  );

  const update = (activity: DayKey, patch: Partial<ActivityForm>) =>
    setForms((f) => ({ ...f, [activity]: { ...f[activity], ...patch } }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const id = playerId.trim();
    if (!name.trim()) return setError("Enter the player's name.");
    if (!/^\d+$/.test(id)) return setError("Player ID must contain only numbers.");
    const missing = days.find((d) => forms[d.activity].requested && !forms[d.activity].slots.length);
    if (missing) return setError(`Choose at least one time for ${missing.label} · ${missing.focus}.`);
    setError("");

    const amount = (activity: DayKey, key: string) =>
      forms[activity].requested ? Number(forms[activity].amounts[key]) || 0 : 0;
    const slots = (activity: DayKey) =>
      forms[activity].requested ? [...forms[activity].slots].sort() : [];

    const submission: Submission = {
      player_id: id,
      submitted_at: new Date().toISOString(),
      requests_monday: forms.monday.requested,
      mon_normal_fc: amount("monday", "mon_normal_fc"),
      mon_refined_fc: amount("monday", "mon_refined_fc"),
      mon_speedup_days: amount("monday", "mon_speedup_days"),
      mon_hours: slots("monday"),
      requests_tuesday: forms.tuesday.requested,
      tue_speedup_days: amount("tuesday", "tue_speedup_days"),
      tue_shards: amount("tuesday", "tue_shards"),
      tue_hours: slots("tuesday"),
      requests_thursday: forms.thursday.requested,
      thu_speedup_days: amount("thursday", "thu_speedup_days"),
      thu_hours: slots("thursday"),
      comment: comment.trim(),
    };

    addPlayer.mutate(
      { player: { player_id: id, name: name.trim(), alliance: alliance.trim() }, submission },
      {
        onSuccess: ({ appointments, waitlist }) => {
          const label = (day: DayKey) => days.find((d) => d.key === day)!.label;
          const parts = [
            ...appointments.map((a) => `${label(a.day)} ${a.slot}`),
            ...waitlist.map((w) => `${label(w.day)} waitlist`),
          ];
          toast.success([`${name.trim()} added`, ...parts].join(" · "));
          onClose();
        },
        onError: (err) => setError(err.message),
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-xs text-mut">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="text-xs text-mut">Player ID</span>
          <input
            value={playerId}
            onChange={(e) => setPlayerId(e.target.value)}
            inputMode="numeric"
            className={inputClass}
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs text-mut">Alliance</span>
          <input
            value={alliance}
            onChange={(e) => setAlliance(e.target.value)}
            list="add-player-alliances"
            className={inputClass}
          />
          <datalist id="add-player-alliances">
            {alliances.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
        </label>
      </div>

      {days.map((d) => {
        const form = forms[d.activity];
        const source = days.find(
          (o) => o.key !== d.key && forms[o.activity].requested && forms[o.activity].slots.length,
        );
        return (
          <fieldset key={d.key} className="rounded-md ring-1 ring-line bg-panel2 px-3 py-2.5">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.requested}
                onChange={(e) => update(d.activity, { requested: e.target.checked })}
                className="accent-primary"
              />
              {d.label} · {d.focus}
            </label>
            {form.requested ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {AMOUNTS[d.activity].map((a) => (
                    <label key={a.key} className="space-y-1">
                      <span className="text-xs text-mut">{a.label}</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        placeholder="0"
                        value={form.amounts[a.key] ?? ""}
                        onChange={(e) => {
                          if (e.target.value.startsWith("-")) return;
                          update(d.activity, {
                            amounts: { ...form.amounts, [a.key]: e.target.value },
                          });
                        }}
                        className={inputClass.replace("bg-panel2", "bg-panel")}
                      />
                    </label>
                  ))}
                </div>
                <div>
                  <div className="flex items-center gap-3 mb-1.5">
                    <span className="text-xs text-mut flex-1">
                      Available times (UTC) · {form.slots.length} selected
                    </span>
                    {source ? (
                      <button
                        type="button"
                        onClick={() => update(d.activity, { slots: forms[source.activity].slots })}
                        className="text-xs text-primary hover:underline"
                      >
                        Copy from {source.label}
                      </button>
                    ) : null}
                    {form.slots.length ? (
                      <button
                        type="button"
                        onClick={() => update(d.activity, { slots: [] })}
                        className="text-xs text-mut hover:text-fg"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-6 sm:grid-cols-8 gap-1">
                    {SLOTS.map((slot) => {
                      const on = form.slots.includes(slot);
                      return (
                        <button
                          key={slot}
                          type="button"
                          aria-pressed={on}
                          aria-label={`${d.label} ${slot}`}
                          onClick={() =>
                            update(d.activity, {
                              slots: on
                                ? form.slots.filter((s) => s !== slot)
                                : [...form.slots, slot],
                            })
                          }
                          className={
                            "rounded font-mono text-[11px] py-1 ring-1 transition-colors " +
                            (on
                              ? "bg-primary text-primary-foreground ring-primary"
                              : "bg-panel ring-line text-mut hover:text-fg")
                          }
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </fieldset>
        );
      })}

      <label className="block space-y-1">
        <span className="text-xs text-mut">Comment (optional)</span>
        <input value={comment} onChange={(e) => setComment(e.target.value)} className={inputClass} />
      </label>

      {error ? (
        <p role="alert" className="text-xs text-warn">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-medium px-3 py-1.5 rounded-md ring-1 ring-line text-mut hover:text-fg"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={addPlayer.isPending}
          className="text-xs font-medium px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50"
        >
          {addPlayer.isPending ? "Adding…" : "Add player"}
        </button>
      </div>
    </form>
  );
}
