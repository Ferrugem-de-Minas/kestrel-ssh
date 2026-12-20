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
          title="Servidor novo"
          icon="shield"
          width={500}
          onClose={() => answer(null)}
          footer={<Buttons onCancel={() => answer(null)} label="Confiar e conectar" onConfirm={() => answer(true)} />}
        >
          <p>
            É a primeira conexão com <strong>{request.host}:{request.port}</strong>. Confira se a impressão digital
            abaixo é a do servidor antes de continuar.
          </p>
          <Fingerprint algorithm={request.algorithm} value={request.fingerprint} />
        </Modal>
      );
    case "hostKeyChanged":
      return (
        <Modal
          title="A chave do servidor mudou"
          tone="danger"
          icon="alert"
          width={500}
          onClose={() => answer(null)}
          footer={
            <button className="primary" onClick={() => answer(null)}>
              Entendi
            </button>
          }
        >
          <p>
            A chave apresentada por <strong>{request.host}:{request.port}</strong> é diferente da que foi guardada.
            Isso pode ser uma reinstalação do servidor, ou alguém interceptando a conexão.
          </p>
          <Fingerprint algorithm={request.algorithm} value={request.fingerprint} />
          <p className="hint">
            A conexão foi bloqueada. Se você tem certeza de que a mudança é legítima, remova a chave antiga em
            "Servidores conhecidos" e conecte de novo.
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
              label={request.confirmLabel ?? "Confirmar"}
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
        Cancelar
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
  const what = request.isPassphrase ? "passphrase da chave" : "senha";
  const cancel = () => answer(null);
  return (
    <Modal
      title={request.retry ? `Tente de novo: ${what}` : `Digite a ${what}`}
      icon="lock"
      onClose={cancel}
      footer={<Buttons onCancel={cancel} label="Conectar" form="secret-form" />}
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
            {request.isPassphrase ? "Essa passphrase não abriu a chave." : "O servidor recusou a última tentativa."}
          </p>
        )}
        <Field label={`${request.isPassphrase ? "Passphrase" : "Senha"} para ${request.hostLabel}`}>
          <input type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Guardar no cofre do sistema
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
      <SearchInput value={filter} onChange={setFilter} placeholder="Filtrar por nome, grupo ou etiqueta" />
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
        {visible.length === 0 && <li className="none">Nenhum host encontrado.</li>}
      </ul>
    </Modal>
  );
}
