"use client";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { rpc, setSession } from "@/lib/data";

export default function Join() {
  const code = useParams<{ code: string }>().code.toUpperCase();
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto max-w-md p-5">
      <form className="card space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await rpc<{ member_id: string; token: string }>("join_trip", { p_code: code, p_name: name });
          setSession(code, { memberId: r.member_id, token: r.token });
          router.push("/trip/" + code);
        } catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        <h1 className="font-display text-2xl">Join trip <span className="font-mono">{code}</span></h1>
        <input className="field" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn primary w-full" disabled={busy}>Join trip</button>
        {error && <p role="alert" className="text-owe">{error}</p>}
      </form>
    </main>
  );
}
