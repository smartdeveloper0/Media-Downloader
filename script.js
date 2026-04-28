document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('url-input');
    const searchBtn = document.getElementById('search-btn');
    const loading = document.getElementById('loading');
    const resultCard = document.getElementById('result-card');
    const errorMessage = document.getElementById('error-message');
    
    // Result elements
    const thumb = document.getElementById('video-thumb');
    const title = document.getElementById('video-title');
    const author = document.getElementById('video-author');
    const buttonsContainer = document.getElementById('download-buttons');

    const progressOverlay = document.getElementById('progress-overlay');
    const progressBarFill = document.getElementById('progress-bar-fill');
    const progressText = document.getElementById('progress-text');
    const progressStats = document.getElementById('progress-stats');
    const cancelBtn = document.getElementById('cancel-btn');

    const navItems = document.querySelectorAll('.nav-item');
    const platformDesc = document.getElementById('platform-desc');

    // UI Platform Switching Logic
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');
            
            input.placeholder = item.getAttribute('data-placeholder');
            platformDesc.textContent = item.dataset.platform === 'youtube' 
                ? `Paste a YouTube URL below to download high-quality videos and audio.`
                : `Paste your ${item.textContent} link below to automatically extract and download media.`;
                
            const color = item.getAttribute('data-color');
            const textCol = (item.dataset.platform === 'twitter' || item.dataset.platform === 'threads') ? '#0f172a' : '#ffffff';

            if(item.dataset.platform === 'youtube') {
                document.documentElement.style.setProperty('--primary', '#ef4444');
                document.documentElement.style.setProperty('--primary-hover', '#dc2626');
                document.documentElement.style.setProperty('--btn-text', '#ffffff');
            } else {
                document.documentElement.style.setProperty('--primary', color);
                document.documentElement.style.setProperty('--primary-hover', color);
                document.documentElement.style.setProperty('--btn-text', textCol);
            }
        });
    });

    let currentPollingId = null;

    const API_BASE = (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost' || window.location.protocol === 'file:')
        ? 'http://127.0.0.1:5000/api'
        : '/api';

    const fetchInfo = async () => {
        const url = input.value.trim();
        if (!url) return;

        // Reset state
        error('');
        hide(resultCard);
        show(loading);

        try {
            const response = await fetch(`${API_BASE}/info?url=${encodeURIComponent(url)}`);
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Failed to fetch video details.');
            }

            renderCard(data);

        } catch (err) {
            error(err.message || 'Error communicating with the server. Is app.py running?');
        } finally {
            hide(loading);
        }
    };

    const startDownload = async (original_url, format_id, ext, title) => {
        try {
            // Show overlay
            show(progressOverlay);
            progressText.textContent = "Connecting to Server...";
            progressBarFill.style.width = "0%";
            progressStats.textContent = "Starting download...";

            const res = await fetch(`${API_BASE}/start_download`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    original_url, format_id, ext, title
                })
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);

            currentPollingId = data.dl_id;
            show(cancelBtn);
            pollProgress(data.dl_id);
        } catch (err) {
            hide(progressOverlay);
            hide(cancelBtn);
            error(err.message || 'Failed to start download');
        }
    };

    cancelBtn.addEventListener('click', async () => {
        if (!currentPollingId) return;
        progressText.textContent = "Canceling...";
        cancelBtn.disabled = true;
        try {
            await fetch(`${API_BASE}/cancel_download?dl_id=${encodeURIComponent(currentPollingId)}`, { method: 'POST' });
        } catch (err) {
            console.error(err);
        } finally {
            cancelBtn.disabled = false;
        }
    });

    const pollProgress = async (dl_id) => {
        if (currentPollingId !== dl_id) return; // Stop polling if id changed

        try {
            const res = await fetch(`${API_BASE}/progress?dl_id=${encodeURIComponent(dl_id)}`);
            const data = await res.json();

            if (data.error) throw new Error(data.error);

            if (data.status === 'downloading') {
                progressText.textContent = `Downloading: ${data.percent}`;
                progressBarFill.style.width = data.percent;
                progressStats.textContent = `Size: ${data.size} | Speed: ${data.speed}`;
                setTimeout(() => pollProgress(dl_id), 500);
            } else if (data.status === 'processing') {
                progressText.textContent = `Processing Video & Audio...`;
                progressStats.textContent = `Finalizing media format, please wait...`;
                progressBarFill.style.width = '100%';
                setTimeout(() => pollProgress(dl_id), 1000);
            } else if (data.status === 'extracting' || data.status === 'starting') {
                progressText.textContent = 'Extracting media streams...';
                progressStats.textContent = 'Negotiating with video delivery servers...';
                setTimeout(() => pollProgress(dl_id), 500);
            } else if (data.status === 'completed') {
                progressText.textContent = 'Complete! Preparing your file...';
                setTimeout(() => {
                    hide(progressOverlay);
                    hide(cancelBtn);
                    window.location.href = `${API_BASE}/serve?dl_id=${encodeURIComponent(dl_id)}`;
                }, 1000);
            } else if (data.status === 'canceled') {
                hide(progressOverlay);
                hide(cancelBtn);
                error('Download was canceled by user.');
            } else if (data.status === 'error') {
                throw new Error(data.error || 'Unknown error during download');
            }
        } catch(err) {
            hide(progressOverlay);
            hide(cancelBtn);
            error(err.message || 'Progress tracking failed');
        }
    };

    const renderCard = (data) => {
        thumb.src = data.thumbnail || 'https://fakeimg.pl/600x400/1e1b4b/818cf8/?text=Media+Preview';
        thumb.onerror = () => {
            thumb.src = 'https://fakeimg.pl/600x400/1e1b4b/818cf8/?text=Preview+Unavailable';
        };
        
        title.textContent = data.title;
        author.textContent = data.uploader;

        buttonsContainer.innerHTML = '';

        if (data.formats && data.formats.length > 0) {
            data.formats.forEach(f => {
                const btn = document.createElement('button');
                
                btn.className = `download-btn ${f.resolution === 'Audio Only' ? 'audio' : 'video'}`;
                
                btn.onclick = () => {
                    startDownload(data.original_url, f.format_id, f.ext, data.title);
                };

                btn.innerHTML = `
                    <span>Download ${f.resolution}</span>
                    <span class="format-note">${f.note} • ${f.ext.toUpperCase()} • ${f.filesize_str || 'Size Unknown'}</span>
                `;
                buttonsContainer.appendChild(btn);
            });
        } else {
            buttonsContainer.innerHTML = '<p style="color: #94a3b8; text-align: center;">No supported formats found.</p>';
        }

        show(resultCard);
    };

    const error = (msg) => {
        if (!msg) {
            hide(errorMessage);
            return;
        }
        errorMessage.textContent = msg;
        show(errorMessage);
    };

    const show = (el) => el.classList.remove('hidden');
    const hide = (el) => el.classList.add('hidden');

    searchBtn.addEventListener('click', fetchInfo);
    input.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') fetchInfo();
    });
});
