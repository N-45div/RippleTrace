import RippleTrace.Model

namespace RippleTrace

variable {q : Query} {es fs : List Edge} {k : Key} {a b : Decision}
    {v w : Visit} {e : Edge} {dir : Direction} {n : Nat}

/-- Each successful step goes away from the root and uses a matching rule. -/
theorem follow_spec (h : follow q v e dir = some w) :
    e.target dir ≠ q.root ∧
    ∃ r, rule (q.kind v.key) e.kind dir (q.kind (e.target dir)) = some r ∧
      w = v.arrive (e.target dir) r := by
  unfold follow at h
  split at h
  · rename_i ok
    obtain ⟨r, hr, eq⟩ := Option.map_eq_some_iff.mp h
    exact ⟨ok.2.2, r, hr, eq.symm⟩
  · contradiction

/-- The recorded depth counts the steps in the walk, which never exceed the bound. -/
theorem bounded (h : Walk q es n v) :
    v.decision.depth = n ∧ n ≤ q.maxDepth := by
  induction h with
  | start => exact ⟨rfl, Nat.zero_le _⟩
  | step _ room _ move ih =>
    obtain ⟨_, _, _, rfl⟩ := follow_spec move
    rw [ih.1] at room
    exact ⟨congrArg Nat.succ ih.1, room⟩

/-- The extension list contains exactly the legal one-step successors within the bound. -/
theorem extensions_iff (q : Query) (es : List Edge) (v w : Visit) :
    w ∈ extensions q es v ↔ v.decision.depth < q.maxDepth ∧
      ∃ e ∈ es, ∃ dir, follow q v e dir = some w := by
  unfold extensions
  split
  · rename_i room
    simp only [List.mem_flatMap, List.mem_filterMap]
    constructor
    · rintro ⟨edge, mem, d, _, move⟩
      exact ⟨room, edge, mem, d, move⟩
    · rintro ⟨_, edge, mem, d, move⟩
      exact ⟨edge, mem, d, by cases d <;> simp, move⟩
  · rename_i full
    simp [full]

/-- With any amount of fuel the enumeration finds exactly the walks that fit in that fuel. -/
theorem walks_iff (q : Query) (es : List Edge) (fuel : Nat) (v : Visit) :
    v ∈ walks q es fuel ↔ ∃ n, n ≤ fuel ∧ Walk q es n v := by
  induction fuel generalizing v with
  | zero =>
    rw [walks, List.mem_singleton]
    constructor
    · rintro rfl
      exact ⟨0, Nat.le_refl _, .start⟩
    · rintro ⟨n, hn, walk⟩
      have : n = 0 := Nat.eq_zero_of_le_zero hn
      subst n
      cases walk
      rfl
  | succ fuel ih =>
    rw [walks, List.mem_cons, List.mem_flatMap]
    constructor
    · rintro (rfl | ⟨u, hu, hv⟩)
      · exact ⟨0, Nat.zero_le _, .start⟩
      · obtain ⟨n, le, walk⟩ := (ih u).mp hu
        obtain ⟨room, edge, mem, d, move⟩ := (extensions_iff ..).mp hv
        exact ⟨n + 1, Nat.succ_le_succ le, .step walk room mem move⟩
    · rintro ⟨n, le, walk⟩
      cases walk with
      | start => exact Or.inl rfl
      | step prior room mem move =>
        exact Or.inr ⟨_, (ih _).mpr ⟨_, Nat.le_of_succ_le_succ le, prior⟩,
          (extensions_iff ..).mpr ⟨room, _, mem, _, move⟩⟩

/-- An enumerated decision for a key is exactly a candidate contributed by a walk. -/
theorem candidates_iff (q : Query) (es : List Edge) (k : Key) (a : Decision) :
    a ∈ candidates q es k ↔ Candidate q es k a := by
  unfold candidates
  rw [List.mem_filterMap]
  constructor
  · rintro ⟨⟨j, d, p⟩, mem, eq⟩
    change (if j = k ∧ (d.depth > 0 ∨ q.kind q.root ≠ .changeRequest)
      then some d else none) = some a at eq
    split at eq
    · rename_i condition
      obtain ⟨rfl, eligible⟩ := condition
      cases eq
      obtain ⟨n, _, walk⟩ := (walks_iff ..).mp mem
      refine ⟨n, p, walk, ?_⟩
      rw [← (bounded walk).1]
      exact eligible
    · contradiction
  · rintro ⟨n, p, walk, eligible⟩
    obtain ⟨depth, bound⟩ := bounded walk
    refine ⟨⟨k, a, p⟩, (walks_iff ..).mpr ⟨n, bound, walk⟩, ?_⟩
    change a.depth = n at depth
    simp [depth, eligible]

/-- Selection returns nothing on the empty list and otherwise a member at least
as strong as every member, breaking equal strengths by minimum depth. -/
theorem best_spec (ds : List Decision) :
    (best ds = none ∧ ds = []) ∨
    ∃ a, best ds = some a ∧ a ∈ ds ∧ ∀ b ∈ ds, AtLeast a b := by
  induction ds with
  | nil => exact Or.inl ⟨rfl, rfl⟩
  | cons a ds ih =>
    right
    rcases ih with ⟨_, rfl⟩ | ⟨b, eq, mem, top⟩
    · exact ⟨a, rfl, by simp, by simp [AtLeast]⟩
    rw [best, eq]
    by_cases h : AtLeast a b
    · refine ⟨a, by simp [h], by simp, ?_⟩
      intro c hc
      rcases List.mem_cons.mp hc with rfl | tail
      · exact Or.inr ⟨rfl, Nat.le_refl _⟩
      · have hbc := top c tail
        unfold AtLeast at *
        omega
    · refine ⟨b, by simp [h], List.mem_cons_of_mem _ mem, ?_⟩
      intro c hc
      rcases List.mem_cons.mp hc with rfl | tail
      · unfold AtLeast at *
        omega
      · exact top c tail

/-- Every reported decision comes from a candidate for the same key. -/
theorem reported_candidate (h : report q es k = some a) : Candidate q es k a := by
  unfold report at h
  rcases best_spec (candidates q es k) with ⟨eq, _⟩ | ⟨b, eq, mem, _⟩
  · rw [eq] at h
    contradiction
  · rw [eq] at h
    cases h
    exact (candidates_iff ..).mp mem

/-- Every candidate has a reported decision at least as strong, with no greater
depth if conditionality and severity tie. -/
theorem never_downgraded (h : Candidate q es k a) :
    ∃ b, report q es k = some b ∧ AtLeast b a := by
  have mem := (candidates_iff ..).mpr h
  rcases best_spec (candidates q es k) with ⟨_, empty⟩ | ⟨b, eq, _, top⟩
  · rw [empty] at mem
    contradiction
  · exact ⟨b, eq, top a mem⟩

/-- A key is reported exactly when it is the non-request root or is reached
by a positive number of steps within the bound. -/
theorem complete_within_bound (q : Query) (es : List Edge) (k : Key) :
    (∃ a, report q es k = some a) ↔
      (k = q.root ∧ q.kind q.root ≠ .changeRequest) ∨
      ∃ n d p, n + 1 ≤ q.maxDepth ∧ Walk q es (n + 1) ⟨k, d, p⟩ := by
  constructor
  · rintro ⟨a, h⟩
    obtain ⟨n, p, walk, eligible⟩ := reported_candidate h
    cases n with
    | zero =>
      cases walk
      exact Or.inl ⟨rfl, eligible.resolve_left (Nat.lt_irrefl 0)⟩
    | succ n => exact Or.inr ⟨n, a, p, (bounded walk).2, walk⟩
  · intro h
    have reach : ∃ a, Candidate q es k a := by
      rcases h with ⟨rfl, nonrequest⟩ | ⟨n, d, p, _, walk⟩
      · exact ⟨_, 0, true, .start, Or.inr nonrequest⟩
      · exact ⟨d, n + 1, p, walk, Or.inl (Nat.succ_pos _)⟩
    obtain ⟨_, candidate⟩ := reach
    obtain ⟨b, eq, _⟩ := never_downgraded candidate
    exact ⟨b, eq⟩

/-- A definite safety candidate gives a definite safety or changed report. -/
theorem definite_safety {depth : Nat} (h : Candidate q es k ⟨false, .safety, depth⟩) :
    ∃ a, report q es k = some a ∧ a.conditional = false ∧
      (a.action = .safety ∨ a.action = .changed) := by
  obtain ⟨⟨c, act, d⟩, eq, top⟩ := never_downgraded h
  refine ⟨_, eq, ?_⟩
  cases c <;> cases act <;> simp [AtLeast, Decision.strength, Action.severity] at top ⊢

/-- A stronger decision preserves definiteness. Decisions that dominate each other coincide. -/
theorem ranking (a b : Decision) :
    (AtLeast a b → b.conditional = false → a.conditional = false) ∧
    (AtLeast a b → AtLeast b a → a = b) := by
  rcases a with ⟨ca, aa, da⟩
  rcases b with ⟨cb, ab, db⟩
  cases ca <;> cases cb <;> cases aa <;> cases ab <;>
    simp [AtLeast, Decision.strength, Action.severity] <;> omega

/-- Adding edges preserves every walk with the same length and final visit. -/
theorem walk_subset (sub : es ⊆ fs) (h : Walk q es n v) : Walk q fs n v := by
  induction h with
  | start => exact .start
  | step _ room mem move ih => exact .step ih room (sub mem) move

/-- Definite membership counts both changed and impacted items. -/
def Definite (result : Option Decision) : Prop :=
  ∃ a, result = some a ∧ a.conditional = false

/-- Adding edges preserves or strengthens each reported decision and retains
every key in the definite changed-or-impacted set. -/
theorem monotone (q : Query) (k : Key) (sub : es ⊆ fs) :
    (∀ a, report q es k = some a → ∃ b, report q fs k = some b ∧ AtLeast b a) ∧
    (Definite (report q es k) → Definite (report q fs k)) := by
  have stronger (a : Decision) (h : report q es k = some a) :
      ∃ b, report q fs k = some b ∧ AtLeast b a := by
    obtain ⟨n, p, walk, eligible⟩ := reported_candidate h
    exact never_downgraded ⟨n, p, walk_subset sub walk, eligible⟩
  refine ⟨stronger, ?_⟩
  rintro ⟨a, eq, definite⟩
  obtain ⟨b, eq', top⟩ := stronger a eq
  exact ⟨b, eq', (ranking b a).1 top definite⟩

/-- Edge lists with the same members give identical optional decisions at every key. -/
theorem order_independent (q : Query) (same : ∀ e, e ∈ es ↔ e ∈ fs) (k : Key) :
    report q es k = report q fs k := by
  have forward := (monotone q k (es := es) (fs := fs) (fun e => (same e).mp)).1
  have backward := (monotone q k (es := fs) (fs := es) (fun e => (same e).mpr)).1
  cases h : report q es k with
  | none =>
    cases h' : report q fs k with
    | none => rfl
    | some b =>
      obtain ⟨_, eq, _⟩ := backward b h'
      rw [h] at eq
      contradiction
  | some a =>
    obtain ⟨b, eq, ba⟩ := forward a h
    obtain ⟨c, eq', cb⟩ := backward b eq
    rw [h] at eq'
    cases eq'
    rw [eq, (ranking a b).2 cb ba]

/-- No rule leads to a change request. A changed rule starts at one, reaches a
requirement or risk control and permits propagation. -/
theorem rule_targets {src dst : NodeType} {kind : EdgeKind} {r : Rule}
    (h : rule src kind dir dst = some r) :
    dst ≠ .changeRequest ∧
      (r.action = .changed → src = .changeRequest ∧
        (dst = .requirement ∨ dst = .riskControl) ∧ r.propagate = true) := by
  unfold rule at h
  split at h <;> cases h <;> simp

/-- A changed visit is definite and propagating. It is the seed or a single
step from a change request to a requirement or risk control. -/
theorem changed_origin (walk : Walk q es n v) (changed : v.decision.action = .changed) :
    v.propagate = true ∧ v.decision.conditional = false ∧
    ((n = 0 ∧ v.key = q.root) ∨
      (n = 1 ∧ q.kind q.root = .changeRequest ∧
        (q.kind v.key = .requirement ∨ q.kind v.key = .riskControl))) := by
  cases walk with
  | start => exact ⟨rfl, rfl, Or.inl ⟨rfl, rfl⟩⟩
  | step prior _ _ move =>
    obtain ⟨_, _, row, rfl⟩ := follow_spec move
    obtain ⟨src, dst, propagates⟩ := (rule_targets row).2 changed
    cases prior with
    | start => exact ⟨propagates, rfl, Or.inr ⟨rfl, src, dst⟩⟩
    | step _ _ _ previous =>
      obtain ⟨_, _, row', rfl⟩ := follow_spec previous
      exact False.elim ((rule_targets row').1 src)

/-- Within one more hop, a reported changed requirement gives its non-root
implemented control a definite safety or changed report. With room for a second
hop, every hazard mitigated by that control gets a definite safety report. -/
theorem risk_control_escalates {req rc : Key} {c : Bool} {depth : Nat}
    (reqType : q.kind req = .requirement)
    (changed : report q es req = some ⟨c, .changed, depth⟩)
    (rcType : q.kind rc = .riskControl) (impl : ⟨req, .implements, rc⟩ ∈ es)
    (away : rc ≠ q.root) (room : depth + 1 ≤ q.maxDepth) :
    (∃ a, report q es rc = some a ∧ a.conditional = false ∧
      (a.action = .safety ∨ a.action = .changed)) ∧
    (∀ h, q.kind h = .hazard → ⟨rc, .mitigates, h⟩ ∈ es → depth + 2 ≤ q.maxDepth →
      ∃ a, report q es h = some a ∧ a.conditional = false ∧ a.action = .safety) := by
  obtain ⟨n, p, walk, _⟩ := reported_candidate changed
  obtain ⟨prop, definite, origin⟩ := changed_origin walk rfl
  change p = true at prop
  change c = false at definite
  subst p
  subst c
  have control : Walk q es (n + 1) ⟨rc, ⟨false, .safety, depth + 1⟩, true⟩ := by
    apply Walk.step (dir := .outgoing) walk room impl
    simp [follow, Edge.origin, Edge.target, away, reqType, rcType, rule, Visit.arrive]
  constructor
  · exact definite_safety (depth := depth + 1) ⟨_, _, control, Or.inl (Nat.succ_pos _)⟩
  intro h hType mitigates space
  have notRoot : h ≠ q.root := by
    intro eq
    rw [eq] at hType
    rcases origin with ⟨_, sameKey⟩ | ⟨_, request, _⟩
    · change req = q.root at sameKey
      rw [sameKey, hType] at reqType
      contradiction
    · rw [request] at hType
      contradiction
  have hazard : Walk q es (n + 2) ⟨h, ⟨false, .safety, depth + 2⟩, false⟩ := by
    apply Walk.step (dir := .outgoing) control space mitigates
    simp [follow, Edge.origin, Edge.target, notRoot, rcType, hType, rule, Visit.arrive]
  have candidate : Candidate q es h ⟨false, .safety, depth + 2⟩ :=
    ⟨_, _, hazard, Or.inl (Nat.succ_pos _)⟩
  obtain ⟨a, eq, certain, act⟩ := definite_safety candidate
  rcases act with safety | isChanged
  · exact ⟨a, eq, certain, safety⟩
  · obtain ⟨_, _, wh, _⟩ := reported_candidate eq
    obtain ⟨_, _, fromChange⟩ := changed_origin wh isChanged
    simp [notRoot, hType] at fromChange

end RippleTrace
