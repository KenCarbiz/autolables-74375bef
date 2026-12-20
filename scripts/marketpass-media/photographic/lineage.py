"""Transitive historical-artwork exclusion.

An artifact is refused for every production use (generation input, master, cutout, background, derivative
source, completed coverage) when its lineage reaches a historical asset at ANY depth. Lineage is the closure
of derived_from / source / inputs over a record graph keyed by SHA-256; a node is historical when its digest is
in the pinned historical set or its record says origin or kind is historical. A missing parent record, a cycle
or a record without lineage is refused, never assumed clean.
"""
import re

SHA = re.compile(r"[0-9a-f]{64}")
EDGES = ("derived_from", "source", "inputs", "lineage")


def parents(rec):
    out = []
    for k in EDGES:
        v = rec.get(k)
        out += [x for x in (v if isinstance(v, (list, tuple)) else [v]) if x] if v is not None else []
    return out


def norm(d):
    return str(d or "").strip().lower()


def _root_attested(rec, d, allow_synthetic, registry=None, receipts=None):
    """A parentless record is a clean root only with its own server-side attestation, never by a bare label.

    An owner-supplied reference must carry a registry pin equal to the node itself and appear in the pinned registry digests;
    a provider generation must carry a receipt digest that the server's receipts (a mapping receipt -> result digest) bind
    to this very node. Without those, nothing is attested (fail closed)."""
    origin = rec.get("origin")
    if origin == "original-provider-generation":
        r = norm(rec.get("provider_receipt_sha256"))
        bound = {norm(k): norm(v) for k, v in receipts.items()} if isinstance(receipts, dict) else {}
        return bool(SHA.fullmatch(r)) and bound.get(r) == d
    if origin == "owner-supplied-reference":
        return bool(rec.get("registry_id")) and norm(rec.get("registry_sha256")) == d and registry is not None and d in {norm(x) for x in registry}
    return origin == "synthetic-test" and allow_synthetic


def refusal(root, graph, historical, allow_synthetic=False, registry=None, receipts=None):
    """Return a reason string if root (a digest) is not provably free of historical lineage, else None.

    The graph must be built from server records. A parentless record needs its provider receipt digest or its registry pin;
    the synthetic-test origin is accepted only when a test passes allow_synthetic."""
    hist = {norm(h) for h in historical}
    seen, stack = set(), [(norm(root), [norm(root)])]
    while stack:
        d, path = stack.pop()
        if d in seen:
            continue
        seen.add(d)
        if not SHA.fullmatch(d):
            return "lineage-digest-malformed:" + d[:16]
        if d in hist:
            return "lineage-reaches-historical-artwork:" + "->".join(p[:12] for p in path)
        rec = graph.get(d)
        if rec is None:
            if d == norm(root):
                return "lineage-record-missing:" + d[:12]
            return "lineage-parent-record-missing:" + d[:12]
        if rec.get("origin") == "historical" or rec.get("kind") == "historical":
            return "lineage-reaches-historical-artwork:" + "->".join(p[:12] for p in path)
        ps = parents(rec)
        if not ps and not _root_attested(rec, d, allow_synthetic, registry, receipts):
            return "lineage-not-recorded:" + d[:12]
        for p in ps:
            if norm(p) in path:
                return "lineage-cycle:" + d[:12]
            stack.append((norm(p), path + [norm(p)]))
    return None
