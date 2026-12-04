import css from "./LinesPreview.sass?inline"
import {Events, Fullscreen, Html} from "@opendaw/lib-dom"
import {Lifecycle} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {StudioService} from "@/service/StudioService"
import {Lines} from "@/lines/Lines"

const className = Html.adoptStyleSheet(css, "LinesPreview")

type Construct = {
    lifecycle: Lifecycle
    service: StudioService
}

// The picture alone, so the panel can be popped out onto a second screen. Double click: fullscreen.
export const LinesPreview = ({lifecycle, service}: Construct) => {
    const output: HTMLElement = <p className="status"/>
    return (
        <div className={className} data-lines-preview="">
            <canvas onInit={canvas => {
                lifecycle.ownAll(
                    Lines.mount(canvas, service),
                    Events.subscribe(canvas, "dblclick", () => Fullscreen.toggle(canvas)))
                output.textContent = Lines.getStatus().error ?? ""
            }}/>
            {output}
        </div>
    )
}
