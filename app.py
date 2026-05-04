from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
import yt_dlp
import os
import tempfile
import uuid
import threading

def format_size(bytes_val):
    if not bytes_val or bytes_val == 0:
        return 'Size Unknown'
    for unit in ['B', 'KB', 'MB', 'GB']:
        if bytes_val < 1024.0:
            return f"{bytes_val:.1f} {unit}"
        bytes_val /= 1024.0
    return f"{bytes_val:.1f} TB"

app = Flask(__name__)
CORS(app)

DOWNLOAD_TASKS = {}

@app.route('/api/info', methods=['GET'])
def get_info():
    url = request.args.get('url')
    if not url:
        return jsonify({'error': 'URL is required'}), 400
    
    ydl_opts = {
        'skip_download': True,
        'quiet': True,
        'no_warnings': True,
        'extractor_args': {'youtube': {'player_client': ['web_safari', 'ios']}}
    }
    
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            formats = info.get('formats', [])
            filtered_formats = []
            
            is_youtube = 'youtube.com' in url.lower() or 'youtu.be' in url.lower()
            
            best_audio = next((f for f in reversed(formats) if f.get('vcodec') == 'none' and f.get('acodec') != 'none'), None)
            if best_audio and is_youtube:
                size = best_audio.get('filesize') or best_audio.get('filesize_approx') or 0
                filtered_formats.append({
                    'format_id': best_audio['format_id'],
                    'ext': 'mp3',
                    'resolution': 'Audio Only',
                    'note': 'High Quality MP3',
                    'url': best_audio['url'],
                    'filesize_str': format_size(size)
                })
            
            combined_formats = [f for f in formats if f.get('acodec') != 'none' and f.get('vcodec') != 'none']
            if combined_formats:
                best_combined = combined_formats[-1]
                size = best_combined.get('filesize') or best_combined.get('filesize_approx') or 0
                filtered_formats.append({
                    'format_id': best_combined['format_id'],
                    'ext': best_combined['ext'],
                    'resolution': best_combined.get('resolution', 'Unknown'),
                    'note': 'Video + Audio',
                    'url': best_combined['url'],
                    'filesize_str': format_size(size)
                })
            else:
                filtered_formats.append({
                    'format_id': 'best',
                    'ext': 'mp4',
                    'resolution': 'Best Available',
                    'note': 'Video (May lack audio if separate streams)',
                    'url': '',
                    'filesize_str': 'Size Unknown'
                })
                
            return jsonify({
                'title': info.get('title'),
                'thumbnail': info.get('thumbnail'),
                'uploader': info.get('uploader'),
                'original_url': url,
                'formats': filtered_formats
            })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

def download_video(dl_id, original_url, format_id, ext, safe_title):
    try:
        temp_dir = tempfile.gettempdir()
        download_folder = os.path.join(temp_dir, 'PrakLoaderDownloads')
        os.makedirs(download_folder, exist_ok=True)
        
        output_template = os.path.join(download_folder, f'{safe_title}_%(id)s_{format_id}.%(ext)s')
        
        def hook(d):
            if DOWNLOAD_TASKS.get(dl_id, {}).get('cancel_requested'):
                raise ValueError("Cancelled by User")
                
            if d['status'] == 'downloading':
                DOWNLOAD_TASKS[dl_id].update({
                    'status': 'downloading',
                    'percent': d.get('_percent_str', '0%').strip(),
                    'size': d.get('_total_bytes_str', d.get('_total_bytes_estimate_str', 'Unknown')),
                    'speed': d.get('_speed_str', '0KiB/s')
                })
            elif d['status'] == 'finished':
                DOWNLOAD_TASKS[dl_id].update({
                    'status': 'processing',
                    'percent': '100%',
                    'size': 'Processing...',
                    'speed': 'Done'
                })

        ydl_opts = {
            'format': format_id,
            'outtmpl': output_template,
            'quiet': True,
            'no_warnings': True,
            'progress_hooks': [hook],
            'extractor_args': {'youtube': {'player_client': ['web_safari', 'ios']}}
        }
        
        if ext == 'mp3':
            try:
                import imageio_ffmpeg
                ydl_opts['ffmpeg_location'] = imageio_ffmpeg.get_ffmpeg_exe()
            except ImportError:
                pass
                
            ydl_opts['postprocessors'] = [{
                'key': 'FFmpegExtractAudio',
                'preferredcodec': 'mp3',
                'preferredquality': '192',
            }]
            
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(original_url, download=True)
            if ext == 'mp3':
                pre_name = ydl.prepare_filename(info)
                filename = os.path.splitext(pre_name)[0] + '.mp3'
            else:
                filename = ydl.prepare_filename(info)
                
        if filename and os.path.exists(filename):
            DOWNLOAD_TASKS[dl_id].update({
                'status': 'completed',
                'filepath': filename,
                'download_name': f"{safe_title}.{ext}"
            })
        else:
             DOWNLOAD_TASKS[dl_id].update({'status': 'error', 'error': 'File not found after download'})
    except Exception as e:
        status_msg = str(e)
        if "Cancelled by User" in status_msg:
            DOWNLOAD_TASKS[dl_id].update({'status': 'canceled', 'error': 'Download was cancelled.'})
            # Clean up partial files
            try:
                # Basic cleanup attempt for partial fragments if possible mapping from output_template
                pass 
            except:
                pass
        else:
            DOWNLOAD_TASKS[dl_id].update({'status': 'error', 'error': status_msg})

@app.route('/api/cancel_download', methods=['POST'])
def cancel_download():
    dl_id = request.args.get('dl_id')
    if dl_id in DOWNLOAD_TASKS:
        DOWNLOAD_TASKS[dl_id]['cancel_requested'] = True
        # Immediately set status to canceled so the UI closes the modal instantly.
        # The background yt_dlp thread will see the cancel_requested flag when it hits the hook.
        DOWNLOAD_TASKS[dl_id]['status'] = 'canceled'
        return jsonify({'success': True})
    return jsonify({'error': 'Not found'}), 404

@app.route('/api/start_download', methods=['POST'])
def start_download():
    data = request.json
    original_url = data.get('original_url')
    format_id = data.get('format_id')
    title = data.get('title', 'download')
    ext = data.get('ext', 'mp4')
    
    if not original_url or not format_id:
        return jsonify({'error': 'Missing parameters'}), 400
        
    safe_title = "".join([c for c in title if c.isalpha() or c.isdigit() or c==' ']).rstrip()
    if not safe_title: safe_title = "download"
    
    dl_id = str(uuid.uuid4())
    DOWNLOAD_TASKS[dl_id] = {'status': 'extracting', 'percent': '0%', 'size': 'Connecting...'}
    
    threading.Thread(target=download_video, args=(dl_id, original_url, format_id, ext, safe_title)).start()
    
    return jsonify({'dl_id': dl_id})

@app.route('/api/progress', methods=['GET'])
def get_progress():
    dl_id = request.args.get('dl_id')
    if dl_id in DOWNLOAD_TASKS:
        return jsonify(DOWNLOAD_TASKS[dl_id])
    return jsonify({'error': 'Not found'}), 404

@app.route('/api/serve', methods=['GET'])
def serve():
    dl_id = request.args.get('dl_id')
    task = DOWNLOAD_TASKS.get(dl_id)
    if not task or task.get('status') != 'completed':
        return "Invalid or incomplete download ID", 400
        
    return send_file(task['filepath'], as_attachment=True, download_name=task.get('download_name', 'download.bin'))

@app.route('/')
def serve_frontend():
    if os.path.exists('index.html'):
        return send_file('index.html')
    return "Frontend not found", 404

@app.route('/<path:path>')
def serve_static(path):
    if os.path.exists(path):
        return send_file(path)
    return "Not Found", 404

if __name__ == '__main__':
    print("Starting PrakLoader Backend API on port 5000...")
    app.run(debug=True, port=5000)
