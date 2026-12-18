"""Fail if a proof was skipped, uses a non-standard axiom, or is not audited.

Lean accepts `sorry` (a hole) with only a warning, and any file can add its own
axiom. So after the build we ask Lean itself which axioms each theorem rests on
(`#print axioms` in RippleTrace/Audit.lean) and compare with the three standard
ones. Every theorem in the package must appear in that audit.
"""
import pathlib
import re
import subprocess
import sys

ALLOWED = {"propext", "Quot.sound", "Classical.choice"}
BANNED = re.compile(
    r"\b(sorry|sorryAx|admit|native_decide|unsafe|implemented_by|extern|opaque|csimp)\b|^\s*(private\s+)?(axiom|partial)\b",
    re.M,
)

problems = []
theorems = set()
for path in sorted(pathlib.Path(".").rglob("*.lean")):
    if ".lake" in path.parts:
        continue  # build output and downloaded packages
    source = path.read_text(encoding="utf-8")
    for match in BANNED.finditer(source):
        line = source.count("\n", 0, match.start()) + 1
        problems.append(f"{path}:{line}: banned word '{match.group(0).strip()}'")
    theorems |= set(re.findall(r"^\s*(?:@\[[^\]]*\]\s*)?(?:private\s+|protected\s+)?theorem\s+([^\s:({\[]+)", source, re.M))

run = subprocess.run(["lake", "env", "lean", "RippleTrace/Audit.lean"], capture_output=True, text=True)
report = run.stdout + run.stderr
print(report)
if run.returncode != 0:
    problems.append("Audit.lean does not compile")

audited = set()
for name, axioms in re.findall(r"'([^']+)' (?:depends on axioms: \[([^\]]*)\]|does not depend on any axioms)", report):
    audited.add(name.split(".")[-1])
    extra = {a.strip() for a in axioms.split(",") if a.strip()} - ALLOWED
    if extra:
        problems.append(f"{name} uses extra axioms: {sorted(extra)}")

missing = {t for t in theorems if t.split(".")[-1] not in audited}
if missing:
    problems.append(f"theorems missing from Audit.lean: {sorted(missing)}")
if not audited:
    problems.append("no theorem was audited")

print(f"{len(audited)} theorems audited, {len(problems)} problems")
for problem in problems:
    print("PROBLEM", problem)
sys.exit(1 if problems else 0)
