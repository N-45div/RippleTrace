/-!
Ripple Trace decision model for resolved nodes and edges (ripple-rules/1.0.0).
Keys are distinct numeric identifiers for the provider's keys. The type of each
key is fixed during a query. Edges to missing nodes are omitted.

We model conditionality, action and depth. We omit via, path, the tie-break on
path strings, titles, locale sorting and SHA-256. These proofs concern the model.
-/

namespace RippleTrace

abbrev Key := Nat

inductive NodeType where
  | changeRequest | requirement | riskControl | hazard | testCase | designPage | pullRequest
  deriving DecidableEq, Repr

inductive EdgeKind where
  | changes | derives | implements | mitigates | verifies | documents | codes
  deriving DecidableEq, Repr

inductive Direction where
  | outgoing | incoming
  deriving DecidableEq, Repr

inductive Action where
  | changed | safety | reverify | codeReview | review
  deriving DecidableEq, Repr

def Action.severity : Action → Nat
  | .changed => 5
  | .safety => 4
  | .reverify => 3
  | .codeReview => 2
  | .review => 1

structure Rule where
  action : Action
  propagate : Bool
  deriving DecidableEq, Repr

/-- The rows of src/engine/rules.js, indexed by the four fields used by rulesFor. -/
def rule : NodeType → EdgeKind → Direction → NodeType → Option Rule
  | .changeRequest, .changes, .outgoing, .requirement => some ⟨.changed, true⟩
  | .changeRequest, .changes, .outgoing, .riskControl => some ⟨.changed, true⟩
  | .requirement, .derives, .incoming, .requirement => some ⟨.review, true⟩
  | .requirement, .derives, .outgoing, .requirement => some ⟨.review, false⟩
  | .requirement, .implements, .outgoing, .riskControl => some ⟨.safety, true⟩
  | .riskControl, .mitigates, .outgoing, .hazard => some ⟨.safety, false⟩
  | .riskControl, .implements, .incoming, .requirement => some ⟨.review, false⟩
  | .requirement, .verifies, .incoming, .testCase => some ⟨.reverify, false⟩
  | .riskControl, .verifies, .incoming, .testCase => some ⟨.reverify, false⟩
  | .requirement, .documents, .incoming, .designPage => some ⟨.review, false⟩
  | .requirement, .codes, .incoming, .pullRequest => some ⟨.codeReview, false⟩
  | _, _, _, _ => none

structure Edge where
  src : Key
  kind : EdgeKind
  dst : Key
  deriving DecidableEq, Repr

def Edge.origin (e : Edge) : Direction → Key
  | .outgoing => e.src
  | .incoming => e.dst

def Edge.target (e : Edge) : Direction → Key
  | .outgoing => e.dst
  | .incoming => e.src

structure Query where
  root : Key
  kind : Key → NodeType
  maxDepth : Nat := 4

/-- The engine expands the root even for a requested limit of zero.
The mathematical bound in a Query counts all hops, including the first. -/
def Query.fromOptions (root : Key) (kind : Key → NodeType) (requested : Nat := 4) : Query :=
  ⟨root, kind, max 1 requested⟩

structure Decision where
  conditional : Bool
  action : Action
  depth : Nat
  deriving DecidableEq, Repr

structure Visit where
  key : Key
  decision : Decision
  propagate : Bool
  deriving DecidableEq, Repr

def Query.start (q : Query) : Visit := ⟨q.root, ⟨false, .changed, 0⟩, true⟩

def Visit.arrive (v : Visit) (k : Key) (r : Rule) : Visit :=
  let conditional := v.decision.conditional ||
    (v.decision.action == .review && v.decision.depth > 0)
  ⟨k, ⟨conditional, r.action, v.decision.depth + 1⟩, r.propagate⟩

/-- An oriented edge can be followed only from a propagating visit, never back to the root. -/
def follow (q : Query) (v : Visit) (e : Edge) (dir : Direction) : Option Visit :=
  if v.propagate = true ∧ e.origin dir = v.key ∧ e.target dir ≠ q.root then
    (rule (q.kind v.key) e.kind dir (q.kind (e.target dir))).map (v.arrive (e.target dir))
  else none

/-- A walk starts with the seed and spends one step on each permitted extension.
Its length is counted independently of the depth recorded in the visit. -/
inductive Walk (q : Query) (es : List Edge) : Nat → Visit → Prop where
  | start : Walk q es 0 q.start
  | step {n : Nat} {v w : Visit} {e : Edge} {dir : Direction}
      (prior : Walk q es n v) (room : v.decision.depth < q.maxDepth)
      (edge : e ∈ es) (move : follow q v e dir = some w) : Walk q es (n + 1) w

/-- A positive-length walk contributes its endpoint. Only a non-request seed contributes itself. -/
def Candidate (q : Query) (es : List Edge) (k : Key) (d : Decision) : Prop :=
  ∃ n p, Walk q es n ⟨k, d, p⟩ ∧ (n > 0 ∨ q.kind q.root ≠ .changeRequest)

def extensions (q : Query) (es : List Edge) (v : Visit) : List Visit :=
  if v.decision.depth < q.maxDepth then
    es.flatMap fun e => [Direction.outgoing, .incoming].filterMap (follow q v e)
  else []

/-- Enumerate by the last step. Removing that step leaves one fewer hop of fuel.
Each occurrence represents a walk, including repeated visits in cycles. -/
def walks (q : Query) (es : List Edge) : Nat → List Visit
  | 0 => [q.start]
  | fuel + 1 => q.start :: (walks q es fuel).flatMap (extensions q es)

def candidates (q : Query) (es : List Edge) (k : Key) : List Decision :=
  (walks q es q.maxDepth).filterMap fun v =>
    if v.key = k ∧ (v.decision.depth > 0 ∨ q.kind q.root ≠ .changeRequest)
    then some v.decision else none

/-- Conditional actions occupy ranks 1–5 and definite actions occupy ranks 6–10. -/
def Decision.strength (d : Decision) : Nat :=
  (if d.conditional then 0 else 5) + d.action.severity

def AtLeast (a b : Decision) : Prop :=
  a.strength > b.strength ∨ (a.strength = b.strength ∧ a.depth ≤ b.depth)

instance (a b : Decision) : Decidable (AtLeast a b) := by
  unfold AtLeast
  infer_instance

def best : List Decision → Option Decision
  | [] => none
  | a :: ds =>
    match best ds with
    | none => some a
    | some b => some (if AtLeast a b then a else b)

def report (q : Query) (es : List Edge) (k : Key) : Option Decision :=
  best (candidates q es k)

/-- Questions left to people. The decision procedures do not answer them. -/
inductive HumanDetermination where
  | whetherConditionalItemChanged
  | whetherResidualRiskIsAcceptable
  | whetherJiraLinksAreCorrectAndComplete
  | planApproval

end RippleTrace
