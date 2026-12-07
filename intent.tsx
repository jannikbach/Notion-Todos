import { Script, Widget } from "scripting"
import { clearOptimisticRender } from "./notion"

clearOptimisticRender()
Widget.reloadAll()
Script.exit("OK")
