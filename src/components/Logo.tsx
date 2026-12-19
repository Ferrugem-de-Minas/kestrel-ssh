import logo from "../assets/logo.svg";

/** O mesmo desenho do ícone do app: o falcão-quiriquiri (kestrel) contra o sol. */
export function Logo({ size = 28 }: { size?: number }) {
  return <img src={logo} width={size} height={size} alt="" aria-hidden="true" className="logo" draggable={false} />;
}
