import Lean.Data.Json
import RippleTrace.Gate

/-!
The input uses node positions for links, roots and planned items. These are the
model's numeric keys. Results use the original string keys so the Node test can
compare them directly with the engine's output.
-/

open Lean (Json toJson)
open RippleTrace

namespace Vectors

def nodeType : String → Except String NodeType
  | "changeRequest" => .ok .changeRequest
  | "requirement" => .ok .requirement
  | "riskControl" => .ok .riskControl
  | "hazard" => .ok .hazard
  | "testCase" => .ok .testCase
  | "designPage" => .ok .designPage
  | "pullRequest" => .ok .pullRequest
  | s => .error s!"unknown node type '{s}'"

def edgeKind : String → Except String EdgeKind
  | "changes" => .ok .changes
  | "derives" => .ok .derives
  | "implements" => .ok .implements
  | "mitigates" => .ok .mitigates
  | "verifies" => .ok .verifies
  | "documents" => .ok .documents
  | "codes" => .ok .codes
  | s => .error s!"unknown edge kind '{s}'"

def direction : String → Except String Direction
  | "in" => .ok .incoming
  | "out" => .ok .outgoing
  | s => .error s!"unknown direction '{s}'"

def actionName : Action → String
  | .changed => "CHANGED"
  | .safety => "SAFETY"
  | .reverify => "REVERIFY"
  | .codeReview => "CODE_REVIEW"
  | .review => "REVIEW"

def ruleAnswer (j : Json) : Except String Json := do
  let id ← j.getObjValAs? String "id"
  let src ← nodeType (← j.getObjValAs? String "atType")
  let kind ← edgeKind (← j.getObjValAs? String "kind")
  let dir ← direction (← j.getObjValAs? String "dir")
  let dst ← nodeType (← j.getObjValAs? String "toType")
  let answer := match rule src kind dir dst with
    | none => Json.null
    | some r => Json.mkObj [
        ("action", toJson (actionName r.action)), ("propagate", toJson r.propagate)]
  return Json.mkObj [("id", toJson id), ("rule", answer)]

structure Node where
  key : String
  kind : NodeType
  teamwork : Bool

def readNode (j : Json) : Except String Node := do
  let key ← j.getObjValAs? String "key"
  let kind ← nodeType (← j.getObjValAs? String "type")
  let teamwork := match j.getObjVal? "source" with
    | .ok (.str "teamwork-graph") => true
    | _ => false
  return ⟨key, kind, teamwork⟩

def readIndex (size : Nat) (j : Json) : Except String Key := do
  let k ← j.getNat?
  if k < size then return k
  throw s!"node index {k} out of range for {size} nodes"

def readEdge (size : Nat) (j : Json) : Except String Edge := do
  let [src, kind, dst] := (← j.getArr?).toList | throw "expected [source, kind, target]"
  return ⟨← readIndex size src, ← edgeKind (← kind.getStr?), ← readIndex size dst⟩

def readStatus : Json → Except String (Option Status)
  | .null => .ok none
  | .str "done" => .ok (some .done)
  | .str "open" => .ok (some .incomplete)
  | _ => .error "expected done, open or null for task status"

-- Task positions identify the tasks themselves, independently of their item keys.
def readPlan (size : Nat) (j : Json) : Except String (Option Plan × Array (Option Status)) := do
  if let .null := j then return (none, #[])
  let mut tasks : Plan := []
  let mut statuses : Array (Option Status) := #[]
  for task in ← j.getArr? do
    let [item, status] := (← task.getArr?).toList | throw "expected [item, status]"
    tasks := ⟨statuses.size, ← readIndex size item⟩ :: tasks
    statuses := statuses.push (← readStatus status)
  return (some tasks.reverse, statuses)

-- Check malformed inputs at build time without printing anything on success.
private def rejected {α : Type} : Except String α → Bool
  | .error _ => true
  | .ok _ => false

#guard rejected (readNode (Json.mkObj [("key", .str "N-0"), ("type", .str "unknown")]))
#guard rejected (readEdge 2 (.arr #[toJson 0, .str "unknown", toJson 1]))
#guard rejected (readIndex 2 (toJson 2))
#guard rejected (readEdge 2 (.arr #[toJson 0, .str "implements", toJson 2]))
#guard rejected (readPlan 2 (.arr #[.arr #[toJson 2, .str "done"]]))

def gateAnswer (nodes : Array Node) (analysis : List Item) (j : Json) : Except String Json := do
  let id ← j.getObjValAs? String "id"
  let (plan, statuses) ← readPlan nodes.size (← j.getObjVal? "plan")
  let result := ready analysis plan (fun k => statuses[k]?.getD none)
  -- The gate returns early with no uncovered keys when there is no plan.
  let uncovered := match plan with
    | none => []
    | some tasks => (needed analysis).filter fun k => !(tasks.any fun t => t.itemKey == k)
  let keys ← uncovered.mapM fun k => do
    let some node := nodes[k]? | throw s!"unknown item {k}"
    pure node.key
  return Json.mkObj [("id", toJson id), ("ready", toJson result), ("uncovered", toJson keys)]

def graphAnswer (j : Json) : Except String Json := do
  let id ← j.getObjValAs? String "id"
  let nodes ← (← j.getObjValAs? (Array Json) "nodes").mapM readNode
  let edges ← (← j.getObjValAs? (List Json) "edges").mapM (readEdge nodes.size)
  let root ← readIndex nodes.size (← j.getObjVal? "root")
  let depth ← j.getObjValAs? Nat "maxDepth"
  let gates ← j.getObjValAs? (Array Json) "gates"
  -- Query.kind is total on Nat. Every index the graph supplies was checked above.
  let some start := nodes[root]? | throw "missing root"
  let nodeAt := fun (k : Key) => nodes[k]?.getD start
  let q := Query.fromOptions root (fun k => (nodeAt k).kind) depth
  let mut decisions : Array Json := #[]
  for k in [:nodes.size] do
    if let some d := report q edges k then
      decisions := decisions.push (Json.mkObj [
        ("key", toJson (nodeAt k).key), ("action", toJson (actionName d.action)),
        ("conditional", toJson d.conditional), ("depth", toJson d.depth)])
  let analysis := items q edges (fun k => (nodeAt k).teamwork)
  let answers ← gates.mapM (gateAnswer nodes analysis)
  return Json.mkObj [("id", toJson id), ("items", .arr decisions), ("gates", .arr answers)]

def lines (rows : Array Json) : String :=
  String.intercalate ",\n" (rows.toList.map Json.compress)

def answers (input : String) : Except String String := do
  let j ← Json.parse input
  let rules ← (← j.getObjValAs? (Array Json) "rules").mapM ruleAnswer
  let graphs ← (← j.getObjValAs? (Array Json) "graphs").mapM graphAnswer
  return "{\"rules\":[\n" ++ lines rules ++ "\n],\"graphs\":[\n" ++ lines graphs ++ "\n]}"

end Vectors

def main (args : List String) : IO Unit := do
  let [path] := args | throw (IO.userError "usage: vectors <inputs.json>")
  match Vectors.answers (← IO.FS.readFile path) with
  | .ok result => IO.println result
  | .error message => throw (IO.userError message)
