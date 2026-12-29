"use client";
import { useState } from "react";
import { excel } from "@/lib/excel";
import { drawTable, pdf, type Draw, type Fonts } from "@/lib/pdf";
import { UserError } from "@/lib/school";
import type { Table } from "@/lib/tables";
import { Button, Dialog, Muted, Problem, useAct, useSay, useStore } from "./kit";

const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf" };
const fileOf = (name: string, type: keyof typeof TYPES, bytes: Uint8Array<ArrayBuffer>) =>
  new File([bytes], `${name.replace(/[^A-Za-z0-9._-]+/g, "-")}.${type}`, { type: TYPES[type] });

let loaded: Promise<Fonts> | undefined;
async function font(name: string) {
  const answer = await fetch(`/fonts/Roboto-${name}.ttf`);
  if (!answer.ok) throw new Error(`Font ${name}: ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
/** The PDF parts are fetched the first time a PDF is made, not with the page. */
async function makePdf(name: string, draw: Draw) {
  loaded ??= Promise.all([font("Regular"), font("Bold")]).then(([regular, bold]) => ({ regular, bold }));
  try { return fileOf(name, "pdf", await pdf(await loaded, draw)); } catch (e) {
    loaded = undefined;
    console.error(e);
    throw new UserError("The PDF could not be made. Check your internet and try again.");
  }
}

function download(file: File) {
  const link = document.createElement("a"), url = URL.createObjectURL(file);
  link.href = url; link.download = file.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A file that is ready. Browsers only open their share window straight after a tap, so it gets its own button. */
function Ready({ file, close }: { file: File; close: () => void }) {
  const say = useSay(), canShare = !!navigator.canShare?.({ files: [file] });
  const share = async () => {
    try { await navigator.share({ files: [file], title: file.name }); close(); } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      // Some browsers offer to share every kind of file, then refuse Excel ones.
      download(file); say("This browser cannot share this file, so it was downloaded instead."); close();
    }
  };
  return <>
    <p className="break-words">{file.name} is ready.</p>
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <Button look="text" onClick={close}>Close</Button>
      <Button look={canShare ? "outline" : "main"} onClick={() => { download(file); say("Downloaded"); close(); }}>Download</Button>
      {canShare && <Button onClick={share}>Share</Button>}
    </div>
  </>;
}

/** Shares what a screen lists, as Excel or PDF. */
export function ShareButton({ table, disabled }: { table: () => Table; disabled?: boolean }) {
  const store = useStore(), { busy, error, act } = useAct(), [open, setOpen] = useState(false), [file, setFile] = useState<File | null>(null);
  const close = () => { setOpen(false); setFile(null); };
  const make = (type: keyof typeof TYPES) => act(async () => {
    const t = table(), name = `${t.title}-${store.today()}`;
    setFile(type === "xlsx" ? fileOf(name, type, excel(store.school, t)) : await makePdf(name, (c) => drawTable(c, store.school, t, store.today())));
  });
  return <>
    <Button look="outline" disabled={disabled} onClick={() => setOpen(true)}>Share</Button>
    {open && <Dialog title="Share" close={close}>
      {file ? <Ready file={file} close={close} /> : <>
        <Muted>Choose Excel to work with the list, or PDF to print or read it.</Muted>
        <Problem>{error}</Problem>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button look="text" onClick={close}>Cancel</Button>
          <Button disabled={busy} onClick={() => make("xlsx")}>Excel</Button>
          <Button disabled={busy} onClick={() => make("pdf")}>{busy ? "Please wait..." : "PDF"}</Button>
        </div>
      </>}
    </Dialog>}
  </>;
}

/** Shares a page made for printing, such as a receipt. */
export function SharePdf({ name, draw }: { name: string; draw: Draw }) {
  const { busy, error, act } = useAct(), [file, setFile] = useState<File | null>(null);
  return <>
    <Problem>{error}</Problem>
    <Button look="outline" disabled={busy} onClick={() => act(async () => setFile(await makePdf(name, draw)))}>{busy ? "Please wait..." : "Share PDF"}</Button>
    {file && <Dialog title="Share" close={() => setFile(null)}><Ready file={file} close={() => setFile(null)} /></Dialog>}
  </>;
}
