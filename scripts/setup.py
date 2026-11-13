"""Install pinned project dependencies using the user's Python and Node runtimes."""
from pathlib import Path
import shutil
import subprocess
import sys
import venv

root=Path(__file__).resolve().parents[1]
if sys.version_info<(3,11):sys.exit('需要 Python 3.11 或更新版本')
if not shutil.which('npm'):sys.exit('需要先安装 Node.js（包含 npm）')
venv.EnvBuilder(with_pip=True).create(root/'.venv')
python=root/'.venv'/('Scripts/python.exe' if sys.platform=='win32' else 'bin/python')
subprocess.run([str(python),'-m','pip','install','-r',str(root/'server/requirements-lock.txt')],check=True)
subprocess.run(['npm','ci'],cwd=root/'web',check=True)
subprocess.run([str(python),str(root/'scripts/doctor.py')],check=True)
print('安装完成。运行 .venv/bin/python scripts/dev.py 启动本机学习工作台。')
