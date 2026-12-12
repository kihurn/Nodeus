#!/bin/sh
# Discover the lab from core1 and collect MAC/ARP tables now (instead of waiting for the schedule).
nd() { docker exec netdisco-netdisco-backend-1 /home/netdisco/bin/netdisco-do "$@"; }
for ip in 172.20.20.11 172.20.20.12 172.20.20.13 172.20.20.14; do nd discover -d $ip; done
for ip in 172.20.20.11 172.20.20.12 172.20.20.13 172.20.20.14; do nd macsuck -d $ip; nd arpnip -d $ip; done
