import type { AppRouter } from "@community-bot/api/routers/index";
import { twitchChatInput, type TwitchChatInput } from "@community-bot/core/twitch-chat";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { FeatureToggle, Panel } from "@/components/dashboard-ui";
import { InlineSpinner, LoadingState } from "@/components/loading-state";
import { Modal } from "@/components/modal";
import { queryClient, trpc } from "@/utils/trpc";

type Item = inferRouterOutputs<AppRouter>["twitchChat"]["list"]["items"][number];
type Editor = { action: "Add" } | { action: "Edit" | "Delete"; row: Item };
const keyOf = ({ id, version }: Item) => ({ id, version });

export default function ChatTools({ kind, channelId, channelName }: { kind: TwitchChatInput["kind"]; channelId?: string; channelName?: string }) {
  const command = kind === "command";
  const input = channelId ? { kind, channelId } : kind;
  const query = useQuery(trpc.twitchChat.list.queryOptions(input));
  const [editor, setEditor] = useState<Editor | null>(null);
  const [feedback, setFeedback] = useState("");
  const [issue, setIssue] = useState<{ field: string; message: string } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const row = editor && "row" in editor ? editor.row : undefined;
  const deleting = editor?.action === "Delete";
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: trpc.twitchChat.list.queryKey(input) }),
    ...(channelId ? [] : [queryClient.invalidateQueries({ queryKey: trpc.features.commandReference.queryKey() })]),
  ]);
  async function complete(message: string) {
    await refresh();
    setEditor(null);
    setFeedback(message);
    if (deleting) requestAnimationFrame(() => addButton.current?.focus());
  }
  const save = useMutation(trpc.twitchChat.save.mutationOptions({
    onSuccess: (saved) => complete(`${command ? "Command" : "Timer"} saved and ${saved.enabled ? "enabled" : "paused"}.`),
    onError: () => void refresh(),
  }));
  const remove = useMutation(trpc.twitchChat.remove.mutationOptions({
    onSuccess: () => complete(command ? "Command deleted." : "Timer deleted."),
    onError: () => void refresh(),
  }));
  const busy = save.isPending || remove.isPending;
  const error = issue?.message || save.error?.message || remove.error?.message;
  function open(next: Editor | null) {
    if (busy) return;
    save.reset();
    remove.reset();
    setFeedback("");
    setIssue(null);
    setEditor(next);
  }

  if (query.isPending) return <LoadingState label={`Loading ${kind}s…`} kind="form" />;
  if (!query.data || query.error?.data?.code === "FORBIDDEN" || query.error?.data?.code === "UNAUTHORIZED")
    return <p role="alert" className="notice error">Couldn’t load {kind}s. <button className="button" onClick={() => void query.refetch()}>Try again</button></p>;
  const { items, prefix } = query.data;
  const label = (item: Item) => command ? prefix + item.name : item.name;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (deleting && row) return remove.mutate({ ...keyOf(row), ...(channelId ? { channelId } : {}) });
    const data = new FormData(event.currentTarget);
    let name = String(data.get("name")).trim();
    if (command && name.startsWith(prefix) && /^[^a-z0-9]/i.test(prefix)) name = name.slice(prefix.length);
    const result = twitchChatInput.safeParse({
      kind, name, message: data.get("message"), enabled: data.has("enabled"),
      intervalMinutes: command ? null : Number(data.get("intervalMinutes")),
    });
    if (!result.success) {
      const problem = result.error.issues[0]!;
      const field = String(problem.path[0]);
      setIssue({ field, message: problem.message });
      const control = event.currentTarget.elements.namedItem(field);
      if (control instanceof HTMLElement) control.focus();
      return;
    }
    setIssue(null);
    save.mutate({ item: result.data, key: row && keyOf(row), ...(channelId ? { channelId } : {}) });
  }

  function toggle({ id, version, enabled, kind, name, message, intervalMinutes }: Item) {
    open(null);
    const result = twitchChatInput.safeParse({ kind, name, message, intervalMinutes, enabled: !enabled });
    if (result.success) save.mutate({ item: result.data, key: { id, version }, ...(channelId ? { channelId } : {}) });
    else setIssue({ field: "", message: "Edit this item to correct its settings before enabling it." });
  }

  return <>
    {query.error && <p className="notice error" role="alert">Couldn’t refresh this list. <button className="button" onClick={() => void query.refetch()}>Try again</button></p>}
    {feedback && <p role="status" className="notice success">{feedback}</p>}
    {!editor && error && <p role="alert" className="notice error">{error}</p>}
    <Panel className="chat-tools" aria-labelledby="chat-title">
      <header>
        <div><h2 id="chat-title">{command ? "Custom commands" : "Live timers"}</h2>
          <p>{channelName ? `#${channelName}` : "Twitch chat"}{items.length ? ` · ${items.filter((item) => item.enabled).length} of ${items.length} on` : ""}</p>
        </div>
        <button ref={addButton} className="button primary" aria-label={`Add ${kind}`} disabled={busy} onClick={() => open({ action: "Add" })}>
          <Plus size={17} aria-hidden="true" /> <span>Add<span className="chat-action-kind"> {kind}</span></span>
        </button>
      </header>
      {!items.length && <div className="chat-empty">
        <h3>{command ? "What do viewers ask most?" : "What should chat hear regularly?"}</h3>
        <p>{command ? <>Try <code>{prefix}schedule</code> to share your next stream time.</> : "Try a stretch reminder every 15 minutes. The first post waits a full interval."}</p>
      </div>}
      {items.map((item) => <article className="chat-row" key={item.id} aria-label={label(item)}>
        <div>
          <h3>{command ? <code>{label(item)}</code> : item.name}</h3>
          {!command && <p className="chat-interval">Every {item.intervalMinutes} {item.intervalMinutes === 1 ? "minute" : "minutes"}</p>}
          <p>{item.message}</p>
        </div>
        <FeatureToggle label={label(item)} enabled={item.enabled} disabled={busy} onClick={() => toggle(item)}
          saving={save.isPending && !editor && save.variables.key?.id === item.id} />
        <div className="actions">
          <button className="button" disabled={busy} aria-label={`Edit ${label(item)}`} onClick={() => open({ action: "Edit", row: item })}>Edit</button>
          <button className="button danger" disabled={busy} aria-label={`Delete ${label(item)}`} onClick={() => open({ action: "Delete", row: item })}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </article>)}
    </Panel>
    <Modal open={!!editor} onClose={() => { if (editor) open(null); }} labelledBy="chat-editor-title" className="chat-dialog">
      {editor && <form onSubmit={submit} onChange={() => { if (issue) setIssue(null); }}>
        <h2 id="chat-editor-title">{editor.action} {kind}{deleting && "?"}</h2>
        {channelName && <p className="subtle">Twitch chat · #{channelName}</p>}
        {deleting && row ? <p>Remove <strong>{label(row)}</strong> and its message from Twitch chat tools? This can’t be undone.</p> : <>
          <div className="field"><label htmlFor="chat-name">{command ? "Command name" : "Timer name"}</label>
            <input id="chat-name" name="name" required disabled={busy} defaultValue={row?.name} maxLength={command ? 32 + prefix.length : 60}
              autoComplete="off" autoCapitalize="none" placeholder={command ? "schedule" : "Stretch break"}
              aria-invalid={issue?.field === "name"} aria-describedby={issue?.field === "name" ? "chat-error name-help" : "name-help"} />
            <small id="name-help">{command ? <>Your prefix <code>{prefix}</code> is added automatically.</> : "Only visible to people managing timers."}</small>
          </div>
          {!command && <div className="field"><label htmlFor="chat-interval">Interval in minutes</label>
            <input id="chat-interval" name="intervalMinutes" type="number" min={1} max={1440} step={1} inputMode="numeric" required disabled={busy} defaultValue={row?.intervalMinutes ?? 15} aria-describedby="interval-help" />
            <small id="interval-help">The first post waits a full interval while live.</small>
          </div>}
          <div className="field"><label htmlFor="chat-message">{command ? "Reply" : "Chat message"}</label>
            <textarea id="chat-message" name="message" required rows={3} maxLength={500} disabled={busy} defaultValue={row?.message}
              placeholder={command ? "We’re live on Tuesdays at 7 PM Central." : "Time for a quick stretch!"}
              aria-invalid={issue?.field === "message"} aria-describedby={issue?.field === "message" ? "chat-error message-help" : "message-help"} />
            <small id="message-help">One line, up to 500 characters. Anyone in chat can see it.</small>
          </div>
          <label className="checkbox"><input type="checkbox" name="enabled" defaultChecked={row?.enabled ?? false} disabled={busy} /> Enabled</label>
        </>}
        {error && <p id="chat-error" className="notice error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button" type="button" disabled={busy} onClick={() => open(null)}>Cancel</button>
          <button className={deleting ? "button danger" : "button primary"} type="submit" disabled={busy}>
            {busy && <InlineSpinner />}{busy ? deleting ? "Deleting…" : "Saving…" : `${deleting ? "Delete" : "Save"} ${kind}`}
          </button>
        </div>
      </form>}
    </Modal>
  </>;
}
