#!/bin/sh
# Show device state, LLDP links, recent eventlog.
q() { docker exec librenms-db sh -c "mariadb -ulibrenms -p\"\$MYSQL_PASSWORD\" librenms -e \"$1\""; }
q "select device_id,hostname,sysName,status,os,version,hardware,sysDescr from devices"
q "select d.sysName local,p.ifName lport,l.remote_hostname,l.remote_port,l.protocol from links l join devices d on d.device_id=l.local_device_id join ports p on p.port_id=l.local_port_id"
q "select e.datetime,d.hostname,e.type,e.message from eventlog e join devices d using(device_id) order by event_id desc limit 12"
