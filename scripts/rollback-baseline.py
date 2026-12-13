#!/usr/bin/env python3
"""Rollback pair: the previous published release, verified against its exact successful signed run.

By default the previous release is resolved from GitHub: the highest `v0.x.y` tag not newer than
VERSION that is not this commit. That is the release the KaiCorp CD host is running when it
reaches this candidate, because it promotes releases one at a time and in order. A reviewed
`release/rollback.json` still overrides the resolution when an exact pair must be pinned by hand.
Either way the run, tag, source and signed digest are verified before anything is built.

`policy` decides the CD lane from `release/deploy.json`: a changed contract label or any change
to the SQLite schema/writer/readiness files since the previous release can never be automatic.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import Request, urlopen

REPO = "Ulzuhan/linkup"
IMAGE = "ghcr.io/ulzuhan/linkup"
ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "release/rollback.json"
POLICY = ROOT / "release/deploy.json"
MAJOR = "0"
CONTRACT = "linkup-sqlite-v1"
WORKFLOW = ".github/workflows/release.yml"
# Schema, SQLite writer and readiness. A change here needs a migration review, never an unattended deploy.
PERSISTENCE = ("internal/database/",)


class Refused(RuntimeError):
    pass


def baseline(path=CONFIG):
    if path == CONFIG and not path.exists():
        return resolve()
    data = json.loads(path.read_text())
    if (set(data) != {"version", "digest", "source", "run", "attempt", "store_contract"}
            or not re.fullmatch(MAJOR + r"\.\d+\.\d+", data.get("version", ""))
            or not re.fullmatch(r"sha256:[a-f0-9]{64}", data.get("digest", ""))
            or not re.fullmatch(r"[a-f0-9]{40}", data.get("source", ""))
            or type(data.get("run")) is not int or data["run"] < 1
            or type(data.get("attempt")) is not int or data["attempt"] < 1
            or data.get("store_contract") != CONTRACT):
        raise Refused("exact reviewed " + MAJOR + ".x rollback release required")
    return data


def version(text):
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", text or "")
    if not match:
        raise Refused("not a release version: " + str(text))
    return tuple(int(part) for part in match.groups())


def current_version():
    path = ROOT / "VERSION"
    if path.is_symlink() or not path.is_file():
        raise Refused("regular VERSION file required")
    value = path.read_text().strip()
    if not re.fullmatch(MAJOR + r"\.\d+\.\d+", value):
        raise Refused("VERSION must hold a " + MAJOR + ".x.y version")
    return value


def head():
    result = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=30)
    if result.returncode or not re.fullmatch(r"[a-f0-9]{40}", result.stdout.strip()):
        raise Refused("cannot read the commit under test")
    return result.stdout.strip()


def registry_digest(tag):
    """Index digest that GHCR serves for X.Y.Z. The signed-subject check in verify() re-proves it."""
    name = IMAGE.split("/", 1)[1]
    with urlopen(f"https://ghcr.io/token?service=ghcr.io&scope=repository:{name}:pull", timeout=30) as response:
        token = json.loads(response.read(65536))["token"]
    request = Request(f"https://ghcr.io/v2/{name}/manifests/{tag[1:]}", method="HEAD", headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json"})
    with urlopen(request, timeout=30) as response:
        digest = response.headers.get("Docker-Content-Digest", "")
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
        raise Refused("registry did not return an index digest for " + tag)
    return digest


# The registry and build attestations retain the original source revisions.
# Pin both the current Git object and the original successful run. Only the
# Git comparison uses the new revision. Verification always uses the original.
_HISTORICAL = {
    ("v0.1.0", "729785e6157b7205cee73fc9dfef03c0b6de8b93"): (
        33572897637, "0ca34375c82b23e962ce3932bf8aa4ec6b5086248ad5adda0b126e7126fd8965",
    ),
    ("v0.1.1", "718fcecae7b82b4e6f058aa647cd3f7feb06cabd"): (
        33573961201, "3a83d5e8229041635b5653b295ef3775eda3414ff9647b134885da00414cfa87",
    ),
    ("v0.1.2", "79a393668b92c80b368fa719d9221194741732e5"): (
        33582453301, "af49b2494a071139f9efb7d2b5e978020243f51c100ae311e87b1458f0a43686",
    ),
    ("v0.1.3", "533b78e1e61b85309be0ed3ca3b8f5268c36f66e"): (
        33583855229, "5c87820c2327004cd44eba1e4025513134f840689600182694fac318962e1f8b",
    ),
    ("v0.1.4", "184af9f13b1715207b283aee6781deda961a753c"): (
        33586931105, "d1f9de100ac2c9d527a08be6b6dda58439ad5595f67b31a74f14fe9d9b2de318",
    ),
    ("v0.1.5", "e18178c5f91999cf8f18a6e3c261d2f420ab4279"): (
        33587976428, "0d1bd6b6f78324e9e45a223f405385e00c230cf304103dc31c9afc57bd59272b",
    ),
    ("v0.2.0", "691e75ad0f0e0a105c5f6501ce5fb9befa4154bb"): (
        33589389392, "b6d56302bb1f8bb02284c2c0a9aff518fd2821c313a37564335726f14e983027",
    ),
    ("v0.2.1", "d365ea0fdd9fd4848e6bc9e7dc3c482dea5a4299"): (
        33590168801, "3bdf86ccbfb1f9b87417c3d392e1f145a03b4bb81262304cb8d3de1f9ecc1b4d",
    ),
    ("v0.2.2", "b87d7c7920f2e20c42e59838689783869b8411ef"): (
        33590628563, "1604114233b3a1b6989438889f959c0f84d10f99bcd015460d0e4b34421faf1b",
    ),
    ("v0.2.3", "1317054401711d6a5fd89fd10b7e2c6bd6e8141c"): (
        33591529635, "67ca109574c872f17331311b364d7f51c6e312894f635c704e214881d035ebed",
    ),
    ("v0.3.0", "345095a8b2e8d9387aae5fd12b36835d833b9dd7"): (
        33592074559, "05a7d783eb5e0178e92d5f85babcf4d9b725227e805174a96f8d6e24901e96ae",
    ),
    ("v0.4.0", "5c8b828b384616a0b7c6f46976af51556ec7b683"): (
        33607923429, "004b57e735cb72001f373ad4794f46e11944148be124ca0ef44e7581ac05dd4e",
    ),
    ("v0.5.0", "e1b8b434fe49cda0fc2085cb9fbf7730fa4306aa"): (
        33913244923, "cc1b65e4ab58bb54cf78ab11769a8388c814bae6dd90b3eafa4ca7ea653c15e6",
    ),
    ("v0.5.1", "b818a7f553a744c836350d4ced2375438b5b5886"): (
        34338115444, "417a99ac784e4810f18b25e723ecb22b46a2e88d055584048499c21b1c6d2799",
    ),
    ("v0.5.2", "12894721aacd74ca2ac89e43cf0feb471c1df5c4"): (
        34366817346, "2bfac0904e55118a68d867cbb1cdc52ca49e96705fc4aa0e6be1ad911565ca54",
    ),
    ("v0.6.0", "8f27fc7fd6855b8f8df2664b44329817a34de218"): (
        34545292621, "c98d695f6035015f4e4f10727850d99761e3555283fe19d1c2f877d57871221e",
    ),
    ("v0.6.1", "ef3b5c12b8fd2fc4274d16dc956986718ba99d98"): (
        34931629530, "e0e7b00b6e04a8b25585646594af28c8c780493b22b4e3e3cc52639f16cbad11",
    ),
    ("v0.7.0", "a0903adeb1d9965350068a513e982f3a8157ed7f"): (
        34953955252, "0d7519838aa555c28fe80df5720eb21e3daf83f8264884af6246e93ffcae4166",
    ),
    ("v0.7.1", "a3a3f1abefa72fccdf4e6ab3a724e39e31433d27"): (
        34954756008, "a94f64bfdaaa579a62f43a46a85bd5198759dc0c08ffe9f44bdd29b85c9d79ea",
    ),
    ("v0.8.0", "9a4def1f14d7ccb549528c2822e933972ae731cd"): (
        36106701737, "a15f7c2bea20a5305d84ccdea640d2d0545cce0a758116a301140e7af2efe0e5",
    ),
    ("v0.8.1", "fc8e0b59f228ea61ea16e528771c744bd3bc599f"): (
        37453232322, "12641ccce01dd5bf6d09e9a8fdd8ea0b8fcd980b64def9c5450e9af48f143e63",
    ),
    ("v0.8.2", "8a446b78893fea62309180243d4da2a0f8596e25"): (
        37537326378, "d1feb2767198e915de2c77b92cac25697979c180f19de7f7c9174c727db9e99a",
    ),
    ("v0.8.3", "ba28d80af46f56b3bbc0596b1b784d66df2eb960"): (
        45764850483, "5e750645cc83ac7248520f4d110a02488a95fcc9c3cd25d9a48fab030988e926",
    ),
    ("v0.8.4", "4fb616d2584064833f4f9f022ae4765fdd8ebca5"): (
        47232941322, "6337ad292246f1013da3a1dade2ec4f663d5c58330dd53be1d1d2576a7e917dc",
    ),
    ("v0.8.5", "c4ff3a849eff872bb2284402923626faa9e9b303"): (
        47287388481, "ef299197c22b02514f87bc283d898f0411e24d93b133c46ce55ec9ff297aa87d",
    ),
    ("v0.8.6", "306ade4500d28f1318167efadda15e8c554701f2"): (
        47330228593, "5334c9b6e2958df83322b9cc81c6f262e6defeb6ed4c8628b67e295d86b5794b",
    ),
    ("v0.8.7", "f20860bd8f8bed40db4dd54da64af0a9a7e10973"): (
        47581154570, "3c257298b52951c0bc75b0fe301c32b82887b2a2f92c749a0e0dadc4c98d8431",
    ),
    ("v0.8.8", "a5dcdec8682e0db60ef2b47b52daf7d800bd5412"): (
        47981217495, "c2589e68c5168bfaa5fdfc7e45bc0e37dcd4e579a9909b086faef7a12c67df70",
    ),
}


def _published_source(tag, current, runs):
    import hashlib

    pinned = _HISTORICAL.get((tag, current))
    if pinned is None:
        return current
    run_id, expected = pinned
    for run in runs:
        original = run.get("head_sha", "")
        if (run.get("id") == run_id and run.get("path") == WORKFLOW
                and run.get("event") == "push" and run.get("head_branch") == tag
                and run.get("status") == "completed" and run.get("conclusion") == "success"
                and (run.get("head_repository") or {}).get("full_name") == REPO
                and isinstance(original, str) and re.fullmatch(r"[0-9a-f]{40}", original)
                and hashlib.sha256(original.encode()).hexdigest() == expected):
            return original
    raise Refused("the original release record does not match the pinned source for " + tag)


def _comparison_commit(source):
    import hashlib

    fingerprint = hashlib.sha256(source.encode()).hexdigest()
    for (_, current), (_, expected) in _HISTORICAL.items():
        if fingerprint == expected:
            return current
    return source


def resolve():
    """Highest v0.x.y tag <= VERSION that is not this commit, with its successful publication run."""
    wanted, here = version(current_version()), head()
    tags = command("gh", "api", f"repos/{REPO}/tags?per_page=100")
    if not isinstance(tags, list) or len(tags) >= 100:
        raise Refused("unexpected tag listing")
    eligible = [(version(t["name"]), t["name"], t["commit"]["sha"]) for t in tags
                if re.fullmatch(r"v" + MAJOR + r"\.\d+\.\d+", t.get("name", ""))
                and version(t["name"]) <= wanted and t.get("commit", {}).get("sha") != here]
    if not eligible:
        raise Refused("no previous " + MAJOR + ".x release to return to")
    _, tag, source = max(eligible)
    runs = command("gh", "api", f"repos/{REPO}/actions/workflows/release.yml/runs"
                   f"?event=push&branch={tag}&status=success&per_page=20").get("workflow_runs", [])
    source = _published_source(tag, source, runs)
    runs = [r for r in runs if r.get("head_sha") == source and r.get("path") == WORKFLOW]
    if not runs:
        raise Refused("no successful publication of " + tag)
    run = max(runs, key=lambda r: r["id"])
    return {"version": tag[1:], "digest": registry_digest(tag), "source": source, "run": run["id"],
            "attempt": run["run_attempt"], "store_contract": CONTRACT}


def changed_persistence(source):
    """Persistence files that differ between the previous release and the commit under test."""
    if not re.fullmatch(r"[a-f0-9]{40}", source or ""):
        raise Refused("exact previous release source required")
    git = ["git", "-C", str(ROOT)]
    if subprocess.run(git + ["cat-file", "-e", source + "^{commit}"], capture_output=True, timeout=30).returncode:
        if subprocess.run(git + ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", source],
                          capture_output=True, timeout=180).returncode:
            raise Refused("cannot fetch the previous release source")
    result = subprocess.run(git + ["diff", "--name-only", source, "HEAD", "--", *PERSISTENCE],
                            capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise Refused("cannot compare persistence files with the previous release")
    return [line for line in result.stdout.splitlines() if line]


def policy(baseline_contract, candidate_contract, baseline_source, path=POLICY):
    """release/deploy.json decides the CD lane; contract or persistence changes can never be automatic."""
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get("deploy") not in ("auto", "manual") or set(data) - {"deploy", "reason"}:
        raise Refused("release/deploy.json must be {\"deploy\": \"auto\"} or manual with a reason")
    if data["deploy"] == "manual" and not (isinstance(data.get("reason"), str) and 0 < len(data["reason"]) <= 300):
        raise Refused("a manual release must explain why in release/deploy.json")
    if not baseline_contract or not candidate_contract:
        raise Refused("both contract sets are required")
    if baseline_contract != candidate_contract and data["deploy"] != "manual":
        raise Refused(f"contracts {baseline_contract} -> {candidate_contract} require deploy: manual")
    changed = changed_persistence(_comparison_commit(baseline_source))
    if changed and data["deploy"] != "manual":
        raise Refused("persistence changed since the previous release (" + ", ".join(changed)
                      + "): migration review and deploy: manual required")
    return data["deploy"]


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise Refused(f"{args[0]} {args[1]} failed")
    return json.loads(result.stdout)


def verify(data):
    record = command("gh", "api", f"repos/{REPO}/actions/runs/{data['run']}")
    if (record.get("id") != data["run"] or record.get("run_attempt") != data["attempt"]
            or record.get("status") != "completed" or record.get("conclusion") != "success"
            or record.get("event") != "push" or record.get("path") != WORKFLOW
            or record.get("head_branch") != "v" + data["version"] or record.get("head_sha") != data["source"]
            or record.get("repository", {}).get("full_name") != REPO
            or record.get("head_repository", {}).get("full_name") != REPO):
        raise Refused("rollback run/source/tag/attempt is not the reviewed successful release")
    verified = command("gh", "attestation", "verify", "oci://" + IMAGE + "@" + data["digest"],
                       "--repo", REPO, "--signer-workflow", REPO + "/" + WORKFLOW,
                       "--source-digest", data["source"], "--source-ref", "refs/tags/v" + data["version"],
                       "--deny-self-hosted-runners", "--format", "json")
    uri = f"https://github.com/{REPO}/actions/runs/{data['run']}/attempts/{data['attempt']}"
    for entry in verified:
        result = entry.get("verificationResult", {})
        certificate = result.get("signature", {}).get("certificate", {})
        if certificate.get("runInvocationURI") == uri and certificate.get("sourceRepositoryDigest") == data["source"] and any(
                s.get("name") == IMAGE and s.get("digest", {}).get("sha256") == data["digest"].split(":")[1]
                for s in result.get("statement", {}).get("subject", [])):
            return
    raise Refused("rollback signed by another run/attempt")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("image", "verify", "policy"))
    parser.add_argument("--baseline-contract")
    parser.add_argument("--candidate-contract")
    parser.add_argument("--baseline-source")
    parser.add_argument("--json", action="store_true", help="print image, version and source of the same resolution")
    args = parser.parse_args()
    if args.action == "policy":
        print(policy(args.baseline_contract, args.candidate_contract, args.baseline_source))
        return
    data = baseline()
    if args.action == "verify":
        verify(data)
    ref = IMAGE + "@" + data["digest"]
    print(json.dumps({"image": ref, "version": data["version"], "source": data["source"]}) if args.json else ref)


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
        print(str(error) if isinstance(error, Refused) else type(error).__name__, file=sys.stderr)
        sys.exit(1)
