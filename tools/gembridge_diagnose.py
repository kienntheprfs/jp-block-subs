#!/usr/bin/env python3
"""Read-only, cross-platform GemBridge/network snapshot; Python stdlib only."""
import argparse, datetime as dt, json, os, platform, re, shutil, socket, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path

def run(cmd, timeout=5):
    if not shutil.which(cmd[0]): return {"available":False,"reason":cmd[0]+" not found"}
    t=time.monotonic()
    try:
        p=subprocess.run(cmd,capture_output=True,text=True,timeout=timeout,errors="replace")
        out=p.stdout.strip()
        out=re.sub(r"(?i)(authorization|token|api[_-]?key|password|secret|cookie)(\s*[:=]\s*)[^\s,;]+",r"\1\2[REDACTED]",out)
        out=re.sub(r"\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b","[JWT_REDACTED]",out)
        return {"available":True,"exit_code":p.returncode,"elapsed_ms":round((time.monotonic()-t)*1000,1),"stdout":out[:8000],"stderr":p.stderr.strip()[:1000]}
    except subprocess.TimeoutExpired: return {"available":True,"timeout":True,"elapsed_ms":round((time.monotonic()-t)*1000,1)}
    except Exception as e: return {"error":type(e).__name__+": "+str(e)[:180]}

def safe_log(line):
    line=re.sub(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", "[EMAIL_REDACTED]", line, flags=re.I)
    line=re.sub(r"(?<![0-9.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9.])", "[IP_REDACTED]", line)
    line=re.sub(r"(?i)(authorization|token|api[_-]?key|password|secret|cookie)(\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+", r"\1\2[REDACTED]", line)
    line=re.sub(r"\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b", "[JWT_REDACTED]", line)
    return line[:1200]

def tcp(host,port,timeout=2):
    t=time.monotonic()
    try:
        with socket.create_connection((host,port),timeout): return {"ok":True,"ms":round((time.monotonic()-t)*1000,1)}
    except Exception as e: return {"ok":False,"ms":round((time.monotonic()-t)*1000,1),"error":type(e).__name__+": "+str(e)[:160]}

def http_root(port=8787,timeout=3):
    t=time.monotonic()
    try:
        req=urllib.request.Request("http://127.0.0.1:%d/"%port,headers={"User-Agent":"jp-block-subs-diagnostic/1"})
        with urllib.request.urlopen(req,timeout=timeout) as r:
            return {"status":r.status,"ms":round((time.monotonic()-t)*1000,1),"server":r.headers.get("Server","")}
    except urllib.error.HTTPError as e: return {"status":e.code,"ms":round((time.monotonic()-t)*1000,1),"body_read":False}
    except Exception as e: return {"error":type(e).__name__+": "+str(e)[:160],"ms":round((time.monotonic()-t)*1000,1)}

def http_root_path(path,port=8787,timeout=3):
    t=time.monotonic()
    try:
        req=urllib.request.Request("http://127.0.0.1:%d%s"%(port,path),headers={"User-Agent":"jp-block-subs-diagnostic/1"})
        with urllib.request.urlopen(req,timeout=timeout) as r:
            return {"status":r.status,"ms":round((time.monotonic()-t)*1000,1)}
    except urllib.error.HTTPError as e: return {"status":e.code,"ms":round((time.monotonic()-t)*1000,1),"body_read":False}
    except Exception as e: return {"error":type(e).__name__+": "+str(e)[:160],"ms":round((time.monotonic()-t)*1000,1)}

def http_samples(path,port=8787,count=5,timeout=3):
    samples=[]
    for _ in range(count):
        t=time.monotonic(); status=None; error=None
        try:
            req=urllib.request.Request("http://127.0.0.1:%d%s"%(port,path),headers={"User-Agent":"jp-block-subs-diagnostic/1"})
            with urllib.request.urlopen(req,timeout=timeout) as response:
                status=response.status
        except urllib.error.HTTPError as e:
            status=e.code; e.close()
        except Exception as e: error=type(e).__name__+": "+str(e)[:120]
        samples.append({"status":status,"ms":round((time.monotonic()-t)*1000,1),**({"error":error} if error else {})})
    times=[x["ms"] for x in samples]
    return {"samples":samples,"responded":sum(x["status"] is not None for x in samples),"min_ms":min(times) if times else None,"max_ms":max(times) if times else None}

def linux_procs():
    found=[]
    for p in Path("/proc").glob("[0-9]*"):
        try:
            name=(p/"comm").read_text().strip()
            cmd=(p/"cmdline").read_bytes().decode(errors="replace").replace("\\0"," ")
            is_gateway="task_gateway.py" in cmd
            if re.search(r"gembridge|tsdproxy|tailscale|cloudflared",name,re.I) or is_gateway:
                d={"pid":int(p.name),"name":"task_gateway.py" if is_gateway else name}
                for line in (p/"status").read_text().splitlines():
                    if line.startswith(("State:","VmRSS:","Threads:")):
                        k,v=line.split(":",1); d[k]=v.strip()
                found.append(d)
        except (OSError,ValueError): pass
    return found

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--peer",default="tk")
    ap.add_argument("--peer-ports",default="22,443,54813")
    ap.add_argument("--output")
    a=ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9.-]{1,253}",a.peer):
        ap.error("--peer must be a hostname, not a command or URL")
    r={"collected_at":dt.datetime.now().astimezone().isoformat(),"host":socket.gethostname(),"platform":platform.platform(),"python":sys.version.split()[0],"read_only":True}
    if sys.platform.startswith("linux"):
        try: r["load_average"]=os.getloadavg()
        except OSError: pass
        try:
            m={}
            for line in Path("/proc/meminfo").read_text().splitlines():
                k,_,v=line.partition(":")
                if k in ("MemTotal","MemAvailable","SwapTotal","SwapFree"): m[k]=v.strip()
            r["memory"]=m
        except OSError: pass
        r["processes"]=linux_procs()
        r["uptime"]=run(["uptime"],2)
        r["cpu_count"]=os.cpu_count()
        r["top_processes"]=run(["ps","-eo","pid,ppid,stat,etime,%cpu,%mem,comm","--sort=-%cpu"],3)
        if "stdout" in r["top_processes"]:
            rows=[line for line in r["top_processes"]["stdout"].splitlines() if not line.strip().startswith(str(os.getpid())+" ")]
            r["top_processes"]["stdout"]="\\n".join(rows[:16])
        r["systemd_units"]={unit:run(["systemctl","show",unit,"-p","ActiveState","-p","SubState","-p","MainPID","-p","NRestarts","--no-pager"],1.5) for unit in ("task-gateway","tsdproxy")}
        # Include only warnings/errors and long-lived proxy requests; redact identities.
        units=run(["journalctl","-u","task-gateway","-u","tsdproxy","--since=-15min","--no-pager","-n","200","-o","short-iso"],3)
        if "stdout" in units:
            selected=[]
            for line in units.pop("stdout").splitlines():
                elapsed=re.search(r"elapsed=([0-9.]+)",line)
                long_request=bool(elapsed and float(elapsed.group(1))>=1000)
                important=re.search(r"warn|error|fail|timeout|timed out|health check|re-resolution|reset|refused",line,re.I)
                if long_request or important: selected.append(safe_log(line))
            units["relevant_lines"]=selected[-80:]
        r["unit_journal"]=units
        log=Path.home()/".pm2/logs/cloudcli-error.log"
        if log.exists():
            try:
                with log.open("rb") as f:
                    f.seek(max(0,log.stat().st_size-131072))
                    lines=f.read().decode(errors="replace").splitlines()
                chosen=[safe_log(line) for line in lines if re.search(r"error|fail|502|unrecognized_model|timeout|exception",line,re.I)]
                r["cloudcli_error_log"]={"path":str(log),"matching_lines":chosen[-60:]}
            except OSError as e: r["cloudcli_error_log"]={"error":str(e)[:160]}
        r["listeners"]=run(["ss","-ltnp"],3)
    elif os.name=="nt":
        r["os_info"]=run(["powershell","-NoProfile","-Command","Get-CimInstance Win32_OperatingSystem | Select LastBootUpTime,TotalVisibleMemorySize,FreePhysicalMemory | ConvertTo-Json -Compress"],8)
        r["processes"]=run(["powershell","-NoProfile","-Command","Get-Process | ? {$_.ProcessName -match 'gembridge|tailscale|tsdproxy'} | Select Id,ProcessName,CPU,WorkingSet64 | ConvertTo-Json -Compress"],8)
    r["localhost_tcp"]={str(p):[tcp("127.0.0.1",p) for _ in range(5)] for p in (8787,8080,54813)}
    r["gateway_http_root"]=http_root()
    r["gateway_http_mcp"]=http_root_path("/mcp")
    r["gateway_http_samples"]={"/":http_samples("/"),"/mcp":http_samples("/mcp")}
    r["cloudcli_http"]={path:http_root_path(path,port=3001,timeout=2) for path in ("/","/health")}
    if shutil.which("tailscale"):
        # Parse locally before truncating: `tailscale status --json` can exceed the
        # generic command-output cap on a large tailnet.
        started=time.monotonic()
        try:
            p=subprocess.run(["tailscale","status","--json"],capture_output=True,text=True,timeout=3,errors="replace")
            x=json.loads(p.stdout) if p.returncode==0 else {}
            r["tailscale_status"]={"available":True,"exit_code":p.returncode,"elapsed_ms":round((time.monotonic()-started)*1000,1),"backend_state":x.get("BackendState"),"self_online":x.get("Self",{}).get("Online"),"peer_count":len(x.get("Peer",{}))}
        except subprocess.TimeoutExpired: r["tailscale_status"]={"available":True,"timeout":True,"elapsed_ms":round((time.monotonic()-started)*1000,1)}
        except Exception as e: r["tailscale_status"]={"available":True,"error":type(e).__name__+": "+str(e)[:160]}
        r["tailscale_ping"]=run(["tailscale","ping","--timeout=2s",a.peer],4)
    else: r["tailscale_status"]={"available":False,"reason":"tailscale CLI missing"}
    peer={"hostname":a.peer}
    if sys.platform.startswith("linux"):
        dns=run(["getent","ahostsv4",a.peer],2)
        addresses=sorted({line.split()[0] for line in dns.get("stdout","").splitlines() if line.split()})
        peer["dns_probe"]={k:v for k,v in dns.items() if k!="stdout"}
    elif os.name=="nt":
        dns=run(["powershell","-NoProfile","-Command","(Resolve-DnsName -Name '"+a.peer+"' -Type A -ErrorAction Stop).IPAddress"],4)
        addresses=sorted(set(dns.get("stdout","").split()))
        peer["dns_probe"]={k:v for k,v in dns.items() if k!="stdout"}
    else:
        addresses=[]
    peer["addresses"]=addresses
    if addresses:
        peer["tcp"]={str(port):tcp(addresses[0],port) for port in sorted({int(x) for x in a.peer_ports.split(",")})}
    else:
        peer["tcp"]={"skipped":"peer DNS did not resolve within bounded timeout"}
    r["peer"]=peer
    data=json.dumps(r,ensure_ascii=False,indent=2)+"\n"
    if a.output:
        p=Path(a.output).expanduser(); p.parent.mkdir(parents=True,exist_ok=True); p.write_text(data,encoding="utf-8")
        print(json.dumps({"written":str(p),"bytes":p.stat().st_size,"collected_at":r["collected_at"]}))
    else: print(data,end="")
if __name__=="__main__": main()
