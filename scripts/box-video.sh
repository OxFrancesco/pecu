# Both phones side by side, with the two waits played fast.
cd /data/home/work/poof/test-output/e2e
cut() { echo "[0:v]trim=$1:$2,setpts=(PTS-STARTPTS)/$3[$4a];[1:v]trim=$1:$2,setpts=(PTS-STARTPTS)/$3[$4b];[$4a][$4b]hstack=inputs=2:shortest=1[$4]"; }
ffmpeg -v error -y -i maker.webm -i guest.webm -filter_complex "$(cut 0 4 1 p1);$(cut 4 30 12 p2);$(cut 30 35 0.7 p3);$(cut 35 56 12 p4);$(cut 56 61 0.7 p5);[p1][p2][p3][p4][p5]concat=n=5:v=1,fps=30,format=yuv420p[v]" -map "[v]" -c:v libx264 -crf 22 -preset veryfast -movflags +faststart poof.mp4
ffprobe -v error -show_entries format=duration,size -of csv=p=0 poof.mp4
ffmpeg -v error -y -i poof.mp4 -vf "fps=0.8,scale=300:-1,tile=8x2" -frames:v 1 sheet.jpg
ffmpeg -v error -y -ss 33.1 -i maker.webm -vf "fps=25,scale=150:-1,tile=12x1" -frames:v 1 exit.jpg
