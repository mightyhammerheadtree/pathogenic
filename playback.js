// Decode on demand with the browser. Keep large videos outside the Wasm heap.
window.webportMovie = (name, loop, ratio) => {
    const video = document.createElement('video');
    const surface = document.createElement('canvas');
    const ctx = surface.getContext('2d', {willReadFrequently:true});
    const state = {failed:false, ready:false, ended:false, video, surface, time:-1};
    let fresh=true, closed=false;
    const mark = () => {
        fresh = true;
        if (!closed) video.requestVideoFrameCallback(mark);
    };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(mark);
    video.muted = true;
    video.playsInline = true;
    video.loop = loop;
    video.onended = () => state.ended = true;
    video.onerror = () => { if (!closed) {state.failed=true;} };
    video.onloadedmetadata = () => {
        const scale = Math.min(1, (loop ? 640 : 960) / video.videoWidth);
        surface.width = Math.round(video.videoWidth * scale);
        surface.height = Math.round(video.videoHeight * scale);
        if (ratio > 0 && Number.isFinite(video.duration)) video.currentTime = ratio * video.duration;
    };
    video.onloadeddata = () => {state.ready=true;};
    state.frame = () => {
        if (closed || document.hidden || video.readyState < 2 || (video.requestVideoFrameCallback && !fresh)) return null;
        if (loop && Math.abs(video.currentTime - state.time) < 0.039) return null;
        fresh = false;
        state.time = video.currentTime;
        ctx.drawImage(video,0,0,surface.width,surface.height);
        return ctx.getImageData(0,0,surface.width,surface.height).data.buffer;
    };
    state.start = () => {
        state.ended = false;
        video.play().catch(err => { if (err.name !== "AbortError") state.failed = true; });
    };
    state.close = () => {closed=true;video.pause(); video.removeAttribute('src'); video.load();surface.width=surface.height=0;};
    video.src = 'media/' + encodeURIComponent(name);
    return state;
};
