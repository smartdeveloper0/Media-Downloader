from firebase_functions import https_fn, options
from firebase_admin import initialize_app, storage
from flask import Flask, request, jsonify
from flask_cors import CORS
import yt_dlp
import uuid
import os
import tempfile
from datetime import timedelta

initialize_app(options={'storageBucket': 'media-downloader-c2210.appspot.com'})

app = Flask(__name__)
CORS(app)

def format_size(bytes_val):
    if not bytes_val or bytes_val == 0:
        return 'Size Unknown'
    for unit in ['B', 'KB', 'MB', 'GB']:
        if bytes_val < 1024.0:
            return f"{bytes_val:.1f} {unit}"
        bytes_val /= 1024.0
    return f"{bytes_val:.1f} TB"

@app.route('/api/info', methods=['GET'])
def get_info():
    url = request.args.get('url')
    if not url:
        return jsonify({'error': 'URL parameter is required'}), 400

    ydl_opts = {
        'quiet': True,
        'no_warnings': True,
        'extract_flat': False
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

@app.route('/api/start_download', methods=['POST'])
def start_download():
    data = request.json
    original_url = data.get('original_url')
    format_id = data.get('format_id')
    ext = data.get('ext', 'mp4')
    safe_title = data.get('title', 'download').replace('/', '_').replace('\\', '_')
    
    if not original_url or not format_id:
        return jsonify({'error': 'Missing url or format_id'}), 400
        
    try:
        temp_dir = tempfile.gettempdir()
        file_name = f"{uuid.uuid4()}_{safe_title}.{ext}"
        temp_path = os.path.join(temp_dir, file_name)
        
        ydl_opts = {
            'format': format_id,
            'outtmpl': temp_path,
            'quiet': False
        }
        
        # Download blocking (Max memory limit dependent on Firebase configuration)
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([original_url])
            
        # Upload to Firebase Storage
        bucket = storage.bucket()
        blob = bucket.blob(f"downloads/{file_name}")
        blob.upload_from_filename(temp_path)
        
        # Make the file publicly accessible for download temporarily
        download_url = blob.generate_signed_url(expiration=timedelta(hours=2), method='GET')
        
        # Cleanup temp memory
        try:
            os.remove(temp_path)
        except:
            pass
            
        return jsonify({'success': True, 'download_url': download_url})
        
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/progress', methods=['GET'])
def progress():
    # Progress polling is unsupported in serverless HTTP triggers.
    return jsonify({'error': 'Unsupported in Firebase functions.'}), 400

@app.route('/api/cancel_download', methods=['POST'])
def cancel_download():
    # Canceling is unsupported for blocking serverless HTTP triggers.
    return jsonify({'error': 'Unsupported in Firebase functions.'}), 400

# Export Flask app to Firebase Functions (Max timeout 540 seconds, 2GB memory for heavy files)
@https_fn.on_request(timeout_sec=540, memory=options.MemoryOption.GB_2, max_instances=10)
def api(req: https_fn.Request) -> https_fn.Response:
    with app.request_context(req.environ):
        return app.full_dispatch_request()
