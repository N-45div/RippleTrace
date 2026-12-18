import RippleTrace.Model

namespace RippleTrace

structure Item where
  key : Key
  decision : Decision
  fromTeamworkGraph : Bool
  deriving DecidableEq, Repr

/-- Attach the provider's source flag to each reported key for the gate. -/
def items (q : Query) (es : List Edge) (fromTeamworkGraph : Key → Bool) : List Item :=
  let keys := ((walks q es q.maxDepth).map Visit.key).eraseDups
  keys.filterMap fun k => (report q es k).map fun d => ⟨k, d, fromTeamworkGraph k⟩

def taskItems (analysis : List Item) : List Item :=
  analysis.filter fun i => !i.decision.conditional && i.decision.action != .changed

/-- The source test in decide.js excludes Teamwork Graph pull requests from coverage. -/
def needed (analysis : List Item) : List Key :=
  ((taskItems analysis).filter fun i => !i.fromTeamworkGraph).map Item.key

structure Task where
  key : Key
  itemKey : Key
  deriving DecidableEq, Repr

abbrev Plan := List Task

inductive Status where
  | done | incomplete
  deriving DecidableEq, Repr

/-- Missing, deleted or unreadable tasks have status none. -/
abbrev TaskStatus := Key → Option Status

def ready (analysis : List Item) (plan : Option Plan) (status : TaskStatus) : Bool :=
  match plan with
  | none => false
  | some tasks =>
    (needed analysis).all (fun k => tasks.any fun t => t.itemKey == k) &&
    tasks.all (fun t => status t.key == some .done)

/-- The gate is ready exactly when a plan exists, covers every needed item key,
and every task in that plan has a readable done status. -/
theorem gate_iff (analysis : List Item) (plan : Option Plan) (status : TaskStatus) :
    ready analysis plan status = true ↔
      ∃ tasks, plan = some tasks ∧
        (∀ k ∈ needed analysis, ∃ t ∈ tasks, t.itemKey = k) ∧
        (∀ t ∈ tasks, status t.key = some .done) := by
  cases plan <;> simp [ready, List.all_eq_true, List.any_eq_true]

/-- Without a plan the gate is not ready. -/
theorem no_plan (analysis : List Item) (status : TaskStatus) :
    ready analysis none status = false := rfl

/-- A single plan task with missing status makes the gate not ready. -/
theorem missing_status (analysis : List Item) (tasks : Plan) (status : TaskStatus) (t : Task)
    (mem : t ∈ tasks) (missing : status t.key = none) :
    ready analysis (some tasks) status = false := by
  cases h : ready analysis (some tasks) status with
  | false => rfl
  | true =>
    obtain ⟨_, eq, _, done⟩ := (gate_iff analysis _ status).mp h
    cases eq
    have hd := done t mem
    rw [missing] at hd
    contradiction

end RippleTrace
