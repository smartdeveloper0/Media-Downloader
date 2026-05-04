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
            let data;
            try {
                data = await response.json();
            } catch (e) {
                throw new Error('Backend is not running or unreachable (received HTML instead of JSON).');
            }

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
            hide(cancelBtn); // Disable cancel logic in serverless
            progressText.textContent = "Connecting to Server...";
            progressBarFill.style.width = "0%";
            progressStats.textContent = "Processing... this may take a few minutes.";

            const res = await fetch(`${API_BASE}/start_download`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    original_url, format_id, ext, title
                })
            });
            let data;
            try {
                data = await res.json();
            } catch (e) {
                throw new Error('Backend is not running or unreachable.');
            }
            if (data.error) throw new Error(data.error);

            if (data.download_url) {
                progressText.textContent = 'Complete! Preparing your file...';
                progressBarFill.style.width = '100%';
                setTimeout(() => {
                    hide(progressOverlay);
                    // trigger download natively from browser
                    const a = document.createElement('a');
                    a.href = data.download_url;
                    a.download = '';
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                }, 1000);
            }
        } catch (err) {
            hide(progressOverlay);
            error(err.message || 'Failed to start download or timed out.');
        }
    };

    cancelBtn.addEventListener('click', async () => {
        // Disabled
    });

    const pollProgress = async (dl_id) => {
        // Disabled for serverless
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
