# Standard library only. Fonts (OFL) come from Alpine packages, so the pages need no internet.
FROM python:3.13-alpine
RUN apk add --no-cache font-inter font-jetbrains-mono
WORKDIR /app
COPY nodeus_data nodeus_data
COPY static static
COPY server.py campus3d.py ./
RUN mkdir static/fonts /data \
 && cp /usr/share/fonts/inter/InterVariable.ttf static/fonts/inter.ttf \
 && cp /usr/share/fonts/jetbrains-mono/JetBrainsMono-Regular.ttf static/fonts/mono-regular.ttf \
 && cp /usr/share/fonts/jetbrains-mono/JetBrainsMono-Medium.ttf static/fonts/mono-medium.ttf \
 && chown nobody /data
USER nobody
CMD ["python", "-u", "server.py"]
