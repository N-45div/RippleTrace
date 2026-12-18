import RippleTrace.Gate
import RippleTrace.Theorems

namespace RippleTrace.Examples

-- 0 requests a change to requirement 1, which implements control 2 for hazard 3.
def kind : Key → NodeType
  | 0 => .changeRequest
  | 2 => .riskControl
  | 3 => .hazard
  | 4 => .pullRequest
  | 5 => .testCase
  | 6 => .designPage
  | _ => .requirement

def request := Query.fromOptions 0 kind
def direct := Query.fromOptions 1 kind
def base : List Edge := [⟨0, .changes, 1⟩, ⟨1, .implements, 2⟩, ⟨2, .mitigates, 3⟩]
def added : List Edge := ⟨0, .changes, 2⟩ :: base
def req : Visit := ⟨1, ⟨false, .changed, 1⟩, true⟩
def control : Visit := ⟨2, ⟨false, .safety, 2⟩, true⟩

/-- The change edge produces a changed visit, and the next hop gives a
definite safety candidate even when the control is also changed directly. -/
theorem competing_walks :
    rule (request.kind 0) .changes .outgoing (request.kind 1) = some ⟨.changed, true⟩ ∧
    follow request request.start ⟨0, .changes, 1⟩ .outgoing = some req ∧
    Walk request base 1 req ∧ Walk request base 2 control ∧
    Candidate request added 2 ⟨false, .safety, 2⟩ ∧
    Candidate request added 2 ⟨false, .changed, 1⟩ := by
  have first : follow request request.start ⟨0, .changes, 1⟩ .outgoing = some req := rfl
  have w₁ : Walk request base 1 req := .step .start (by decide) (by decide) first
  have w₂ : Walk request base 2 control :=
    .step (dir := .outgoing) (e := ⟨1, .implements, 2⟩) w₁ (by decide) (by decide) rfl
  have sub : base ⊆ added := fun _ mem => List.mem_cons_of_mem _ mem
  exact ⟨rfl, first, w₁, w₂, ⟨2, true, walk_subset sub w₂, Or.inl (by decide)⟩,
    reported_candidate (by rfl)⟩

/-- Control 2 leaves the definite impacted set when the direct change edge is
added. It remains definite and the hazard still gets a safety report. -/
theorem impacted_can_become_changed :
    base ⊆ added ∧
    report request base 2 = some ⟨false, .safety, 2⟩ ∧
    report request added 2 = some ⟨false, .changed, 1⟩ ∧
    2 ∈ (taskItems (items request base (fun _ => false))).map Item.key ∧
    2 ∉ (taskItems (items request added (fun _ => false))).map Item.key ∧
    Definite (report request added 2) ∧
    report request added 3 = some ⟨false, .safety, 2⟩ := by
  have sub : base ⊆ added := fun _ mem => List.mem_cons_of_mem _ mem
  have before : report request base 2 = some ⟨false, .safety, 2⟩ := rfl
  exact ⟨sub, before, rfl, by decide, by decide,
    (monotone request 2 sub).2 ⟨_, before, rfl⟩, rfl⟩

/-- The competing safety candidate is dominated by a definite safety or changed report. -/
theorem safety_witness :
    ∃ a, report request added 2 = some a ∧ AtLeast a ⟨false, .safety, 2⟩ ∧
      a.conditional = false ∧ (a.action = .safety ∨ a.action = .changed) := by
  have safety := competing_walks.2.2.2.2.1
  obtain ⟨a, eq, top⟩ := never_downgraded safety
  obtain ⟨b, eq', result⟩ := definite_safety safety
  rw [eq] at eq'
  cases eq'
  exact ⟨a, eq, top, result⟩

/-- Hazard 3 gets a definite safety report for changes at requirement depths zero and one. -/
theorem hazard_at_both_depths :
    (∃ a, report direct base 3 = some a ∧ a.conditional = false ∧ a.action = .safety) ∧
    (∃ a, report request added 3 = some a ∧ a.conditional = false ∧ a.action = .safety) := by
  have zero := risk_control_escalates (q := direct) (es := base) (req := 1) (rc := 2)
    (c := false) (depth := 0) rfl rfl rfl (by decide) (by decide) (by decide)
  have one := risk_control_escalates (q := request) (es := added) (req := 1) (rc := 2)
    (c := false) (depth := 1) rfl rfl rfl (by decide) (by decide) (by decide)
  exact ⟨zero.2 3 rfl (by decide) (by decide), one.2 3 rfl (by decide) (by decide)⟩

/-- Reversing and duplicating the edges preserves the decision for the control. -/
theorem repeated_edges :
    report request added 2 = report request (added.reverse ++ added) 2 :=
  order_independent request (fun _ => by simp) 2

def cycle : List Edge := [⟨7, .derives, 1⟩, ⟨8, .derives, 7⟩, ⟨7, .derives, 8⟩]

/-- The cycle 7–8–7 admits a four-step walk from 1 ending at 8.
The shorter conditional review at depth two is selected for 8. -/
theorem cyclic_walk :
    Walk direct cycle 4 ⟨8, ⟨true, .review, 4⟩, true⟩ ∧
    report direct cycle 8 = some ⟨true, .review, 2⟩ := by
  have mem : (⟨8, ⟨true, .review, 4⟩, true⟩ : Visit) ∈ walks direct cycle 4 := by decide
  obtain ⟨n, _, walk⟩ := (walks_iff ..).mp mem
  have length : 4 = n := (bounded walk).1
  subst n
  exact ⟨walk, rfl⟩

def chain : List Edge := [
  ⟨7, .derives, 1⟩, ⟨8, .derives, 7⟩, ⟨9, .derives, 8⟩,
  ⟨10, .derives, 9⟩, ⟨5, .verifies, 10⟩]

/-- Test 5 is absent at limit four and present one hop farther at limit five. -/
theorem one_hop_beyond :
    report direct chain 10 = some ⟨true, .review, 4⟩ ∧
    report direct chain 5 = none ∧
    report { direct with maxDepth := 5 } chain 5 = some ⟨true, .reverify, 5⟩ := by
  decide

/-- A requested limit of zero still lets the engine's seed reach requirement 1.
It does not reach control 2 by the second hop. -/
theorem zero_requested :
    report (Query.fromOptions 0 kind 0) base 1 = some ⟨false, .changed, 1⟩ ∧
    report (Query.fromOptions 0 kind 0) base 2 = none := by
  decide

-- Pull request 4 comes from Teamwork Graph. Test 5 is conditional on 7.
def gateEdges : List Edge := [
  ⟨4, .codes, 1⟩, ⟨6, .documents, 1⟩, ⟨7, .derives, 1⟩, ⟨5, .verifies, 7⟩]
def analysis := items direct gateEdges (· == 4)
def plan : Plan := [⟨60, 6⟩, ⟨70, 7⟩]
def done : TaskStatus := fun _ => some .done
def missingPR : TaskStatus := fun k => if k = 40 then none else some .done

/-- Only 6 and 7 need coverage. A plan covering both passes with done tasks.
No plan, missing coverage, an open task or an unreadable extra task blocks it. -/
theorem gate_cases :
    4 ∈ (taskItems analysis).map Item.key ∧ 4 ∉ needed analysis ∧
    5 ∉ (taskItems analysis).map Item.key ∧ needed analysis = [6, 7] ∧
    ready analysis (some plan) done = true ∧
    ready analysis none done = false ∧
    ready analysis (some [⟨60, 6⟩]) done = false ∧
    ready analysis (some plan) (fun _ => some .incomplete) = false ∧
    ready analysis (some (⟨40, 4⟩ :: plan)) missingPR = false := by
  exact ⟨by decide, by decide, by decide, rfl, rfl, no_plan _ _, rfl, rfl,
    missing_status _ _ _ ⟨40, 4⟩ (by decide) rfl⟩

end RippleTrace.Examples
