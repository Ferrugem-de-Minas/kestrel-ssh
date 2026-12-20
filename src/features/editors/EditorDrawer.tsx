import { useUi } from "../../state/uiStore";
import { GroupEditor } from "./GroupEditor";
import { HostEditor } from "./HostEditor";
import { IdentityEditor, KeyEditor, KeyGenerator, KeyImporter } from "./KeychainEditors";
import { SnippetEditor } from "./SnippetEditor";
import { TunnelEditor } from "./TunnelEditor";

/** Gaveta da direita: um formulário por vez. */
export function EditorDrawer() {
  const editor = useUi((s) => s.editor);
  if (!editor) return null;
  // `key` recomeça o formulário quando o item muda.
  const key = JSON.stringify(editor);
  switch (editor.type) {
    case "host":
      return <HostEditor key={key} id={editor.id} group={editor.group} />;
    case "group":
      return <GroupEditor key={key} path={editor.path} parent={editor.parent} />;
    case "keyGenerate":
      return <KeyGenerator key={key} />;
    case "keyImport":
      return <KeyImporter key={key} />;
    case "key":
      return <KeyEditor key={key} id={editor.id} />;
    case "identity":
      return <IdentityEditor key={key} id={editor.id} />;
    case "tunnel":
      return <TunnelEditor key={key} id={editor.id} />;
    case "snippet":
      return <SnippetEditor key={key} id={editor.id} />;
  }
}
