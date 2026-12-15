#Requires AutoHotkey v2.0
#SingleInstance Force
try {
    if A_Args.Length != 1
        throw Error("Missing source")
    source := A_Args[1]
    if source = "test"
        value := "Clipboard test successful"
    else {
        if !RegExMatch(source, "^https://raw\.githubusercontent\.com/sahilgulati492005-ctrl/Study-Tools/[0-9a-f]{40}/[A-Za-z0-9._/-]+$")
            throw Error("Invalid source")
        req := ComObject("WinHttp.WinHttpRequest.5.1")
        req.SetTimeouts(5000, 5000, 10000, 15000)
        req.Open("GET", source, false)
        req.Send()
        if req.Status != 200
            throw Error("Download failed")
        value := req.ResponseText
        if value = ""
            throw Error("Empty response")
    }
    A_Clipboard := value
    if !ClipWait(2)
        throw Error("Clipboard unavailable")
    Notify("Copied")
} catch {
    Notify("Copy failed")
}

Notify(message) {
    toast := Gui("+AlwaysOnTop -Caption +ToolWindow +E0x08000000")
    toast.BackColor := "242424"
    toast.MarginX := 18
    toast.MarginY := 10
    toast.SetFont("s10 cFFFFFF", "Segoe UI")
    toast.AddText("Center", message)
    toast.Show("Hide AutoSize")
    toast.GetPos(,, &w, &h)
    MonitorGetWorkArea(MonitorGetPrimary(), &l, &t, &r, &b)
    toast.Show("NoActivate x" (r-w-20) " y" (b-h-20))
    Sleep(1400)
    toast.Destroy()
}
