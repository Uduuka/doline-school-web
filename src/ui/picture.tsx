"use client";
import { useRef } from "react";
import { pictureUrl, shrink, type PictureUse } from "@/lib/picture";
import { UserError } from "@/lib/school";
import { Button, Muted, Problem, useAct } from "./kit";

/** A picture kept in a record, in base64. */
export const Picture = ({ data, alt, className }: { data: string; alt: string; className: string }) => (
  // eslint-disable-next-line @next/next/no-img-element -- it is part of the school's own records
  <img src={pictureUrl(data)} alt={alt} className={`object-contain ${className}`} />
);

/** `name` is what the buttons call the picture. */
export function PicturePicker({ title, name, use, data, note, change }: {
  title: string; name: string; use: PictureUse; data: string; note: string; change: (data: string) => void;
}) {
  const { busy, error, act } = useAct(), input = useRef<HTMLInputElement>(null);
  const read = (file: File) => act(async () => {
    const small = await shrink(file, use);
    if (!small) throw new UserError("That picture could not be used. Choose a PNG or JPG file.");
    change(small);
  });
  return (
    <div className="flex items-center gap-4">
      {data && <Picture data={data} alt={`The ${name}`} className="size-20 shrink-0" />}
      <div className="min-w-0">
        <p>{title}</p>
        <Muted>{note}</Muted>
        <input ref={input} type="file" accept="image/*" hidden aria-label={`Choose ${name}`}
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) read(file); }} />
        <Button look="text" className="-ml-3" disabled={busy} onClick={() => input.current!.click()}>{data ? `Change ${name}` : `Choose ${name}`}</Button>
        {data && <Button look="text" disabled={busy} onClick={() => change("")}>Remove {name}</Button>}
        <Problem>{error}</Problem>
      </div>
    </div>
  );
}
