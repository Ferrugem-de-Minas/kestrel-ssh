import { tr } from "../lib/i18n";
import { useState } from "react";
import { hostAddress } from "../lib/hostColor";
import { matches } from "../lib/format";
import { useDialogs, type DialogRequest } from "../state/dialogsStore";
import { useHosts } from "../state/hostsStore";
import { Field } from "./fields";
import { HostAvatar } from "./HostAvatar";
import { SearchInput } from "./Menu";
import { Modal } from "./Modal";

/** Renderiza o primeiro diálogo da fila do `dialogsStore`. */
export function DialogHost() {
  const current = useDialogs((s) => s.queue[0]);
  const answer = useDialogs((s) => s.answer);
  if (!current) return null;
  // `key` força estado novo a cada pedido.
  return <DialogView key={current.id} request={current.request} answer={answer} />;
}

type Props<T extends DialogRequest["type"]> = {
  request: Extract<DialogRequest, { type: T }>;
  answer: (v: unknown) => void;
};

function DialogView({ request, answer }: { request: DialogRequest; answer: (v: unknown) => void }) {
  switch (request.type) {
    case "secret":
      return <SecretDialog request={request} answer={answer} />;
    case "form":
      return <FormDialog request={request} answer={answer} />;
    case "pickHosts":
      return <PickHostsDialog request={request} answer={answer} />;
    case "trustHostKey":
      return (
        <Modal
          title={tr("Servidor novo", "New server")}
          icon="shield"
          width={500}
          onClose={() => answer(null)}
          footer={<Buttons onCancel={() => answer(null)} label={tr("Confiar e conectar", "Trust and connect")} onConfirm={() => answer(true)} />}
        >
          <p>
            {tr("É a primeira conexão com ", "This is the first connection to ")}<strong>{request.host}:{request.port}</strong>{tr(". Confira se a impressão digital abaixo é a do servidor antes de continuar.", ". Check that the fingerprint below belongs to the server before continuing.")}
          </p>
          <Fingerprint algorithm={request.algorithm} value={request.fingerprint} />
        </Modal>
      );
    case "hostKeyChanged":
      return (
        <Modal
          title={tr("A chave do servidor mudou", "The server key has changed")}
          tone="danger"
          icon="alert"
          width={500}
          onClose={() => answer(null)}
          footer={
            <button className="primary" onClick={() => answer(null)}>
              {tr("Entendi", "Got it")}
            </button>
          }
        >
          <p>
            {tr("A chave apresentada por ", "The key presented by ")}<strong>{request.host}:{request.port}</strong>{tr(" é diferente da que foi guardada. Isso pode ser uma reinstalação do servidor, ou alguém interceptando a conexão.", " is different from the saved one. The server may have been reinstalled, or someone may be intercepting the connection.")}
          </p>
          <Fingerprint algorithm={request.algorithm} value={request.fingerprint} />
          <p className="hint">
            {tr("A conexão foi bloqueada. Se você tem certeza de que a mudança é legítima, remova a chave antiga em \"Servidores conhecidos\" e conecte de novo.", "The connection was blocked. If you are sure the change is legitimate, remove the old key in \"Known servers\" and connect again.")}
          </p>
        </Modal>
      );
    case "confirm":
      return (
        <Modal
          title={request.title}
          tone={request.danger ? "danger" : "default"}
          icon={request.danger ? "trash" : undefined}
          onClose={() => answer(null)}
          footer={
            <Buttons
              onCancel={() => answer(null)}
              label={request.confirmLabel ?? tr("Confirmar", "Confirm")}
              onConfirm={() => answer(true)}
              danger={request.danger}
            />
          }
        >
          <p>{request.message}</p>
        </Modal>
      );
  }
}

/** Com `form`, o botão principal envia o formulário em vez de chamar `onConfirm`. */
function Buttons(p: { onCancel: () => void; label: string; onConfirm?: () => void; form?: string; danger?: boolean; disabled?: boolean }) {
  return (
    <>
      <button type="button" onClick={p.onCancel}>
        {tr("Cancelar", "Cancel")}
      </button>
      <button
        className={p.danger ? "primary danger" : "primary"}
        type={p.form ? "submit" : "button"}
        form={p.form}
        onClick={p.onConfirm}
        disabled={p.disabled}
      >
        {p.label}
      </button>
    </>
  );
}

function Fingerprint({ algorithm, value }: { algorithm: string; value: string }) {
  return (
    <div className="fingerprint">
      <span>{algorithm}</span>
      <code>{value}</code>
    </div>
  );
}

function SecretDialog({ request, answer }: Props<"secret">) {
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(true);
  const what = request.isPassphrase ? tr("passphrase da chave", "key passphrase") : tr("senha", "password");
  const cancel = () => answer(null);
  return (
    <Modal
      title={request.retry ? tr(`Tente de novo: ${what}`, `Try again: ${what}`) : tr(`Digite a ${what}`, `Enter the ${what}`)}
      icon="lock"
      onClose={cancel}
      footer={<Buttons onCancel={cancel} label={tr("Conectar", "Connect")} form="secret-form" />}
    >
      <form
        id="secret-form"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (text) answer({ secret: text, remember });
        }}
      >
        {request.retry && (
          <p className="form-error">
            {request.isPassphrase ? tr("Essa passphrase não abriu a chave.", "That passphrase didn't unlock the key.") : tr("O servidor recusou a última tentativa.", "The server refused the last attempt.")}
          </p>
        )}
        <Field label={tr(`${request.isPassphrase ? "Passphrase" : "Senha"} para ${request.hostLabel}`, `${request.isPassphrase ? "Passphrase" : "Password"} for ${request.hostLabel}`)}>
          <input type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {tr("Guardar no cofre do sistema", "Save in the system vault")}
        </label>
      </form>
    </Modal>
  );
}

function FormDialog({ request, answer }: Props<"form">) {
  const [values, setValues] = useState(() => Object.fromEntries(request.fields.map((f) => [f.name, f.initial ?? ""])));
  const cancel = () => answer(null);
  return (
    <Modal
      title={request.title}
      onClose={cancel}
      footer={<Buttons onCancel={cancel} label={request.submitLabel ?? "OK"} form="form-dialog" />}
    >
      <form
        id="form-dialog"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          answer(values);
        }}
      >
        {request.message && <p className="pre-line">{request.message}</p>}
        {request.fields.map((f) => (
          <Field key={f.name} label={f.label}>
            <input
              type={f.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={values[f.name]}
              placeholder={f.placeholder}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            />
          </Field>
        ))}
      </form>
    </Modal>
  );
}

function PickHostsDialog({ request, answer }: Props<"pickHosts">) {
  const hosts = useHosts((s) => s.hosts);
  const [selected, setSelected] = useState(() => request.selected.filter((id) => hosts.some((h) => h.id === id)));
  const [filter, setFilter] = useState("");
  const cancel = () => answer(null);
  const visible = hosts.filter((h) => matches(filter, h.label, h.hostname, h.group, ...h.tags));
  const toggle = (id: string) => {
    if (request.single) setSelected([id]);
    else setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  return (
    <Modal
      title={request.title}
      width={480}
      onClose={cancel}
      footer={
        <Buttons
          onCancel={cancel}
          label={selected.length > 1 ? `${request.submitLabel} (${selected.length})` : request.submitLabel}
          onConfirm={() => answer(selected)}
          disabled={selected.length === 0}
        />
      }
    >
      <SearchInput value={filter} onChange={setFilter} placeholder={tr("Filtrar por nome, grupo ou etiqueta", "Filter by name, group or tag")} />
      <ul className="pick-list">
        {visible.map((h) => (
          <li key={h.id}>
            <label>
              <input
                type={request.single ? "radio" : "checkbox"}
                name="picked-host"
                checked={selected.includes(h.id)}
                onChange={() => toggle(h.id)}
              />
              <HostAvatar host={h} size={28} />
              <span className="two-lines">
                <strong>{h.label}</strong>
                <small>{hostAddress(h)}</small>
              </span>
            </label>
          </li>
        ))}
        {visible.length === 0 && <li className="none">{tr("Nenhum host encontrado.", "No hosts found.")}</li>}
      </ul>
    </Modal>
  );
}
