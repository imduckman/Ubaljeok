FROM redis:7.4-alpine
COPY infra/redis/persistent.sh /usr/local/bin/persistent.sh
RUN sed -i 's/\r$//' /usr/local/bin/persistent.sh
USER redis
CMD ["sh", "/usr/local/bin/persistent.sh"]
